import { describe, expect, it } from "vitest";
import { NoopLogger } from "@corely/kernel";
import { Test } from "@nestjs/testing";
import request from "supertest";
import type { NextFunction, Response } from "express";
import { PUBLIC_CONTEXT_METADATA_KEY } from "../../../shared/public";
import type { ContextAwareRequest } from "../../../shared/request-context";
import { CmsPublicController } from "../adapters/http/cms-public.controller";
import { CmsReaderAuthGuard } from "../adapters/http/cms-reader-auth.guard";
import { CmsApplication } from "../application/cms.application";
import { CmsPostEntity } from "../domain/cms-post.entity";
import type {
  CmsPostListParams,
  CmsPostRepositoryPort,
} from "../application/ports/cms-post-repository.port";
import { GetPublicCmsPostUseCase } from "../application/use-cases/get-public-cms-post.usecase";
import { ListPublicCmsPostsUseCase } from "../application/use-cases/list-public-cms-posts.usecase";

class FakePostRepo implements CmsPostRepositoryPort {
  lastListParams: CmsPostListParams | null = null;
  lastFindOptions: { publishedOnly?: boolean } | undefined;
  post: CmsPostEntity | null = null;
  listResponse: { items: CmsPostEntity[]; total: number } = { items: [], total: 0 };

  async create(): Promise<void> {}
  async save(): Promise<void> {}
  async findById(): Promise<CmsPostEntity | null> {
    return this.post;
  }
  async findBySlug(
    _tenantId: string,
    slug: string,
    opts?: { publishedOnly?: boolean }
  ): Promise<CmsPostEntity | null> {
    this.lastFindOptions = opts;
    if (!this.post || this.post.slug !== slug) {
      return null;
    }
    if (opts?.publishedOnly && this.post.status !== "PUBLISHED") {
      return null;
    }
    return this.post;
  }
  async list(params: CmsPostListParams): Promise<{ items: CmsPostEntity[]; total: number }> {
    this.lastListParams = params;
    return this.listResponse;
  }
}

const createPost = (status: "DRAFT" | "PUBLISHED", slug = "test-post") =>
  CmsPostEntity.create({
    id: "post-1",
    tenantId: "tenant-1",
    workspaceId: "workspace-1",
    status,
    slug,
    title: "Test Post",
    excerpt: null,
    coverImageFileId: null,
    contentJson: { type: "doc", content: [] },
    contentHtml: "<p>Test</p>",
    contentText: "Test",
    publishedAt: status === "PUBLISHED" ? new Date() : null,
    authorUserId: "user-1",
    createdAt: new Date(),
  });

describe("Public CMS use cases", () => {
  it("looks up dot-only slugs through the public HTTP route with the existing publication checks", async () => {
    const repo = new FakePostRepo();
    repo.post = createPost("PUBLISHED", "..");
    const getPublicPost = new GetPublicCmsPostUseCase({ logger: new NoopLogger(), postRepo: repo });
    const module = await Test.createTestingModule({
      controllers: [CmsPublicController],
      providers: [{ provide: CmsApplication, useValue: { getPublicPost } }],
    })
      .overrideGuard(CmsReaderAuthGuard)
      .useValue({ canActivate: () => false })
      .compile();
    const app = module.createNestApplication();
    let cmsEnabled = true;
    app.use((req: ContextAwareRequest, _res: Response, next: NextFunction) => {
      req.publicContext = {
        tenantId: "tenant-1",
        workspaceId: "workspace-1",
        workspaceSlug: "test",
        resolutionMethod: "path",
        publicEnabled: true,
        publicModules: { cms: cmsEnabled },
      };
      next();
    });

    try {
      await app.init();
      const api = request(app.getHttpServer());
      const response = await api.get("/public/cms/post").query({ slug: ".." }).expect(200);
      expect(response.body.post.slug).toBe("..");

      repo.post = createPost("DRAFT", "..");
      await api.get("/public/cms/post").query({ slug: ".." }).expect(404);

      repo.post = createPost("PUBLISHED", "..");
      cmsEnabled = false;
      await api.get("/public/cms/post").query({ slug: ".." }).expect(404);
    } finally {
      await app.close();
    }
  });

  it("forwards the public list tag while retaining workspace and published-post filters", async () => {
    const repo = new FakePostRepo();
    const listPublicPosts = new ListPublicCmsPostsUseCase({
      logger: new NoopLogger(),
      postRepo: repo,
    });
    const module = await Test.createTestingModule({
      controllers: [CmsPublicController],
      providers: [{ provide: CmsApplication, useValue: { listPublicPosts } }],
    })
      .overrideGuard(CmsReaderAuthGuard)
      .useValue({ canActivate: () => false })
      .compile();
    const app = module.createNestApplication();
    app.use((req: ContextAwareRequest, _res: Response, next: NextFunction) => {
      req.publicContext = {
        tenantId: "tenant-1",
        workspaceId: "workspace-1",
        workspaceSlug: "test",
        resolutionMethod: "path",
        publicEnabled: true,
        publicModules: { cms: true },
      };
      next();
    });
    try {
      await app.init();
      const api = request(app.getHttpServer());
      await api.get("/public/cms/posts").query({ tag: " so-tay-chu-tiem-vi " }).expect(200);
      expect(repo.lastListParams).toMatchObject({
        tenantId: "tenant-1",
        workspaceId: "workspace-1",
        tag: "so-tay-chu-tiem-vi",
        publishedOnly: true,
      });
      await api.get("/public/cms/posts").expect(200);
      expect(repo.lastListParams?.tag).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it("rejects draft posts on public lookup", async () => {
    const repo = new FakePostRepo();
    repo.post = createPost("DRAFT");
    const useCase = new GetPublicCmsPostUseCase({
      logger: new NoopLogger(),
      postRepo: repo,
    });

    const result = await useCase.execute(
      { slug: "test-post" },
      {
        tenantId: "tenant-1",
        workspaceId: "workspace-1",
        metadata: {
          [PUBLIC_CONTEXT_METADATA_KEY]: {
            workspaceSlug: "test",
            resolutionMethod: "path",
            publicEnabled: true,
            publicModules: { cms: true },
          },
        },
      }
    );

    expect(result.ok).toBe(false);
    expect(repo.lastFindOptions?.publishedOnly).toBe(true);
  });

  it("returns published posts on public lookup", async () => {
    const repo = new FakePostRepo();
    repo.post = createPost("PUBLISHED");
    const useCase = new GetPublicCmsPostUseCase({
      logger: new NoopLogger(),
      postRepo: repo,
    });

    const result = await useCase.execute(
      { slug: "test-post" },
      {
        tenantId: "tenant-1",
        workspaceId: "workspace-1",
        metadata: {
          [PUBLIC_CONTEXT_METADATA_KEY]: {
            workspaceSlug: "test",
            resolutionMethod: "path",
            publicEnabled: true,
            publicModules: { cms: true },
          },
        },
      }
    );

    expect(result.ok).toBe(true);
    expect(repo.lastFindOptions?.publishedOnly).toBe(true);
  });
});
