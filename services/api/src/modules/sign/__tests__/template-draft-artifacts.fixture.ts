import { DownloadSignArtifactUseCase, FinalizeSignRequestUseCase } from "../application/use-cases";
import { restoreFixture } from "./restore-fixture";
import { unzipSync } from "fflate";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, readFile, writeFile, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { X509Certificate } from "node:crypto";
import { PdfArtifactEngine } from "../infrastructure/pdf/pdf-artifact-engine";
import { PrismaCeremonyRepository } from "../infrastructure/persistence/prisma-ceremony.repository";
import request from "supertest";
import { Test } from "@nestjs/testing";
import { randomUUID } from "node:crypto";
import { expect, vi } from "vitest";
import {
  templateDraftBody,
  type TemplateDraftScenario,
  type publishFixtureTemplate,
} from "./template-draft-publication.fixture";
import type { completeFixtureCeremony } from "./template-draft-ceremony.fixture";

export async function verifyFixtureArtifacts(
  { db, f, access, saveSignTemplate, archiveSignTemplate }: TemplateDraftScenario,
  {
    objects,
    storage,
    adapter,
    attachSignTemplateSource,
    bytes,
    sha256,
    templateId,
    row,
    publisher,
    saved,
    signature,
  }: Awaited<ReturnType<typeof publishFixtureTemplate>>,
  {
    templates,
    uow,
    getSignRequest,
    createSignRequestDraft,
    recipients,
    input,
    requestKey,
    engagement,
    coaching,
    req,
    getSignRequestProgress,
    deliverSignInvitation,
    exchangeSignInvitation,
    reviewSignRequest,
    previewSignAcceptance,
    acceptSignRequest,
    declineSignRequest,
    sendSignRequest,
    send,
    event,
    answers,
    acceptance,
    voidSignRequest,
    expireSignRequests,
  }: Awaited<ReturnType<typeof completeFixtureCeremony>>
) {
  const body = templateDraftBody;
  // Exercise ordered and parallel authority with distinct recipient sessions.
  const pairId = randomUUID();
  await saveSignTemplate.execute(f.ctx, pairId, randomUUID(), {
    ...body,
    layout: {
      ...saved.layout,
      roles: [...saved.layout.roles, { id: "reviewer", name: "Reviewer" }],
      fields: [signature, { ...signature, id: "reviewer-signature", roleId: "reviewer" }],
    },
  });
  await attachSignTemplateSource.execute(f.ctx, pairId, { base64: bytes.toString("base64") });
  await publisher.execute(f.ctx, pairId, { revision: 1 });
  const pairInput = {
    ...input,
    templateId: pairId,
    templateRevision: 1,
    recipients: [
      ...recipients,
      { roleId: "reviewer", name: "Other reviewer", email: "reviewer@example.invalid" },
    ],
  };
  async function fakeInbox(id: string, roleId: string) {
    const row = await db.signCeremonyRecipient.findFirstOrThrow({
      where: { requestId: id, roleId },
    });
    let link = "";
    await deliverSignInvitation.execute(
      {
        ...event,
        requestId: id,
        recipientId: row.id,
        digest: row.tokenDigest!,
        deliveryId: randomUUID(),
      },
      {
        sendEmail: async (mail) => {
          link = mail.text!.split("#").pop()!;
          return { provider: "test", providerMessageId: "fixture" };
        },
      }
    );
    return link;
  }
  const pair = await createSignRequestDraft.execute(f.ctx, pairInput, randomUUID());
  await sendSignRequest.execute(f.ctx, pair.requestId, send);
  expect(
    (await getSignRequestProgress.execute(f.ctx, pair.requestId)).recipients.map((s) => s.status)
  ).toEqual(["INVITED", "WAITING"]);
  const firstSession = (
    await exchangeSignInvitation.execute(await fakeInbox(pair.requestId, "client"))
  ).session;
  const firstReview = await reviewSignRequest.execute(firstSession);
  await expect(
    acceptSignRequest.execute(firstSession, {
      ...acceptance,
      review: firstReview.review,
      values: [{ fieldId: "reviewer-signature", value: "Other role" }],
    })
  ).rejects.toThrow();
  const nextAnswers = { ...answers, review: firstReview.review };
  const choice = await previewSignAcceptance.execute(firstSession, nextAnswers);
  await acceptSignRequest.execute(firstSession, {
    ...nextAnswers,
    confirmation: choice.confirmation,
  });
  const lastSession = (
    await exchangeSignInvitation.execute(await fakeInbox(pair.requestId, "reviewer"))
  ).session;
  await declineSignRequest.execute(lastSession);
  expect((await getSignRequestProgress.execute(f.ctx, pair.requestId)).status).toBe("DECLINED");
  const parallel = await createSignRequestDraft.execute(
    f.ctx,
    { ...pairInput, routing: "parallel" },
    randomUUID()
  );
  await sendSignRequest.execute(f.ctx, parallel.requestId, send);
  expect(
    (await getSignRequestProgress.execute(f.ctx, parallel.requestId)).recipients.map(
      (s) => s.status
    )
  ).toEqual(["INVITED", "INVITED"]);
  const revoked = await fakeInbox(parallel.requestId, "client");
  await voidSignRequest.execute(f.ctx, parallel.requestId);
  await expect(exchangeSignInvitation.execute(revoked)).rejects.toThrow();
  const expiring = await createSignRequestDraft.execute(f.ctx, pairInput, randomUUID());
  await sendSignRequest.execute(f.ctx, expiring.requestId, send);
  await db.signCeremony.updateMany({
    where: { requestId: expiring.requestId },
    data: { expiresAt: new Date(Date.now() - 1) },
  });
  await expireSignRequests.execute();
  expect((await getSignRequestProgress.execute(f.ctx, expiring.requestId)).status).toBe("EXPIRED");
  expect(
    await db.signCeremonyRecipient.count({
      where: { requestId: expiring.requestId, envelope: { not: null } },
    })
  ).toBe(0);
  const certDir = await mkdtemp(join(tmpdir(), "sign-test-certificate-"));
  try {
    const engine = new PdfArtifactEngine();
    const artifactRepo = new PrismaCeremonyRepository(db);
    const finalizeSignRequest = new FinalizeSignRequestUseCase(
      artifactRepo,
      templates,
      adapter,
      engine,
      uow,
      f.audit,
      f.outbox
    );
    const downloadSignArtifact = new DownloadSignArtifactUseCase(
      access,
      artifactRepo,
      adapter,
      engine,
      uow,
      f.audit
    );
    const ref = { tenantId: f.tenantA, workspaceId: f.workspaceA, requestId: req.requestId };
    process.env.SIGN_CERT_FILE = join(certDir, "test.crt");
    process.env.SIGN_KEY_FILE = join(certDir, "test.key");
    process.env.SIGN_TRUST_FILE = process.env.SIGN_CERT_FILE;
    await expect(finalizeSignRequest.execute(ref)).rejects.toThrow();
    expect((await getSignRequestProgress.execute(f.ctx, req.requestId)).status).toBe("COLLECTED");
    execFileSync(
      process.env.SIGN_OPENSSL_BIN ?? "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=Untrusted Corely Test Fixture",
        "-keyout",
        process.env.SIGN_KEY_FILE,
        "-out",
        process.env.SIGN_CERT_FILE,
      ],
      { stdio: "ignore" }
    );
    process.env.SIGN_TRUSTED_FINGERPRINTS = new X509Certificate(
      await readFile(process.env.SIGN_CERT_FILE)
    ).fingerprint256;
    const change = artifactRepo.change.bind(artifactRepo);
    const fault = vi.spyOn(artifactRepo, "change").mockImplementation((ref, patch, tx) => {
      if (patch.status === "COMPLETED") {
        throw Error("Simulated failure after storage");
      }
      return change(ref, patch, tx);
    });
    const render = vi.spyOn(engine, "generate");
    await expect(finalizeSignRequest.execute(ref)).rejects.toThrow(
      "Simulated failure after storage"
    );
    fault.mockRestore();
    await finalizeSignRequest.execute(ref);
    await finalizeSignRequest.execute(ref);
    expect(render).toHaveBeenCalledTimes(1);
    expect((await getSignRequestProgress.execute(f.ctx, req.requestId)).status).toBe("COMPLETED");
    const archived = await downloadSignArtifact.execute(f.ctx, req.requestId);
    await expect(downloadSignArtifact.execute(f.ctx, req.requestId, "evidence")).rejects.toThrow(
      "denied"
    );
    await db.rolePermissionGrant.create({
      data: {
        tenantId: f.tenantA,
        roleId: f.managerRole,
        permissionKey: "sign.requests.export",
        effect: "ALLOW",
      },
    });
    const bundle = await downloadSignArtifact.execute(f.ctx, req.requestId, "evidence");
    if (process.env.SIGN_FIXTURE_EXPORT_DIR) {
      const dir = process.env.SIGN_FIXTURE_EXPORT_DIR;
      await writeFile(join(dir, "sample-signed.pdf"), Buffer.from(archived.base64, "base64"), {
        flag: "wx",
      });
      await writeFile(join(dir, "sample-bundle.zip"), Buffer.from(bundle.base64, "base64"), {
        flag: "wx",
      });
      await copyFile(process.env.SIGN_CERT_FILE, join(dir, "sample-public.crt"));
    }
    await expect(
      engine.verify(Buffer.from(archived.base64, "base64"), new Date(Date.now() + 3 * 86400000))
    ).rejects.toThrow();
    const parts = unzipSync(Buffer.from(bundle.base64, "base64"));
    expect(Buffer.from(parts["original.pdf"])).toEqual(bytes);
    expect(
      JSON.parse(Buffer.from(parts["evidence.json"]).toString()).acceptances[0].values
    ).toEqual(acceptance.values);
    expect(JSON.parse(Buffer.from(parts["verification.json"]).toString()).artifactSha256).toBe(
      archived.sha256
    );

    await Promise.all(
      [1, 2].map(() => coaching.verified(f.tenantA, f.workspaceA, req.requestId, archived.sha256))
    );
    expect(
      await db.coachingEngagementEvent.count({
        where: { engagementId: engagement.id, eventType: "coaching.agreement.verified" },
      })
    ).toBe(1);
    await restoreFixture(ref, archived.sha256, objects);
    const altered = Buffer.from(archived.base64, "base64");
    altered[7] ^= 1;
    await expect(engine.verify(altered)).rejects.toThrow();
    process.env.SIGN_TRUSTED_FINGERPRINTS = "untrusted";
    await expect(engine.verify(Buffer.from(archived.base64, "base64"))).rejects.toThrow(
      "certificate"
    );
    await expect(
      downloadSignArtifact.execute({ ...f.ctx, workspaceId: f.workspaceA2 }, req.requestId)
    ).rejects.toThrow();
  } finally {
    await rm(certDir, { recursive: true, force: true });
    for (const name of [
      "SIGN_CERT_FILE",
      "SIGN_KEY_FILE",
      "SIGN_TRUST_FILE",
      "SIGN_TRUSTED_FINGERPRINTS",
      "SIGN_PUBLIC_ORIGIN",
      "SIGN_DELIVERY_KEY",
    ]) {
      delete process.env[name];
    }
  }

  await expect(
    createSignRequestDraft.execute(f.ctx, { ...input, routing: "parallel" }, requestKey)
  ).rejects.toThrow("different");
  await expect(
    getSignRequest.execute({ ...f.ctx, workspaceId: f.workspaceA2 }, req.requestId)
  ).rejects.toThrow("not found");
  expect(
    (
      await db.outboxEvent.findMany({
        where: { tenantId: f.tenantA, eventType: "sign.request.draft_created.v1" },
      })
    )
      .map((row) => row.payloadJson)
      .join("")
  ).not.toContain("example.invalid");
  const key = randomUUID();
  expect(
    (await archiveSignTemplate.execute(f.ctx, templateId, key, { revision: 3 })).archived
  ).toBe(true);
  expect(
    (await archiveSignTemplate.execute(f.ctx, templateId, key, { revision: 3 })).revision
  ).toBe(4);
  await expect(
    saveSignTemplate.execute(f.ctx, templateId, randomUUID(), {
      ...body,
      expectedRevision: 4,
    })
  ).rejects.toThrow("archived");
  expect((await publisher.execute(f.ctx, templateId, { revision: 2 })).canonicalSha256).toBe(
    sha256
  );
  await expect(createSignRequestDraft.execute(f.ctx, input, randomUUID())).rejects.toThrow(
    "active template"
  );
  expect((await getSignRequest.execute(f.ctx, req.requestId)).canonicalSha256).toBe(sha256);
  await storage.putObject({
    tenantId: f.tenantA,
    objectKey: row.objectKey,
    contentType: "application/pdf",
    bytes: Buffer.from("%PDF-altered"),
  });
  await expect(
    adapter.read({ tenantId: f.tenantA, workspaceId: f.workspaceA, templateId, sha256 })
  ).rejects.toThrow("integrity");
}
