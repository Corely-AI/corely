# Paid 1:1 coaching in Corely Backoffice

**One Backoffice workspace.** Alex uses the Booking, Invoices, Corely Sign, Forms, CRM, and Documents features already available in the workspace. Maya uses public browser links served by the same Backoffice deployment to book, sign, and answer questionnaires. Stripe handles the payment. Alex sees Maya’s upcoming appointment and prior sessions on the same CRM contact.

[Implementation tickets and dependency order](./implementation-tickets.md)

**Example.** Maya Chen books a 45-minute strategy session with Alex Morgan for €120 on Thursday, 10 December 2026 at 10:00 CET. All names, records, prices, and dates shown are sample data.

**Image captions.** _Existing_ identifies Corely screens rendered in Chromium from checkout `8eec665e5` using browser fixtures. _Proposed_ identifies static design mockups. The screens illustrate sample payment, invitation, and signature states. The automatic handoff between payment, Sign, and Booking is the proposed behavior in steps 3 and 4.

## 1. Open the existing tools in Backoffice

**All apps** is the workspace’s navigation catalog. Each **Open** button takes Alex to a feature in the same Backoffice workspace. **Corely Sign → Signing templates** holds the agreement, **Booking → Services** holds the paid offer, and **CRM → People** leads to the client record.

_Existing · All apps in Backoffice_

![The Backoffice app catalog shows Open buttons for CRM, Booking, Corely Sign, Invoices, and Forms.](assets/existing-app-catalog.png)

## 2. Coach sets up the service and agreement

In **Corely Sign → Signing templates**, Alex prepares and publishes the 1:1 Coaching Agreement with a single client signer. In the proposed **Booking → Services** flow, Alex selects the published template revision on the service and enables automatic sending after payment.

_Existing · Corely Sign templates_

![Corely Sign’s template list shows the 1:1 Coaching Agreement at revision 3.](assets/existing-sign-templates.png)

Corely’s current offer editor covers price, duration, availability, and the requirement for payment and an agreement. In the proposed service settings, Alex connects the Corely Sign template, edits the two questionnaires, and sets the prep and debrief email timing. Corely adds the secure questionnaire link for each client.

_Existing · Backoffice offer editor_

![Corely’s existing offer editor shows a EUR 120 price, a 45-minute session, required payment and agreement, and weekly availability.](assets/existing-offer-editor.png)

_Proposed · Attach the Corely Sign template and configure follow-up_

![Booking service settings show a Corely Sign template, an option to send when payment is captured, and reminder timing.](assets/design-forms-and-emails.png)

## 3. Payment starts the Corely Sign request

Maya chooses a slot, sees the price and signature deadline in her timezone, and continues to Stripe. Once Corely verifies the **payment captured** event, it issues the invoice, creates one Corely Sign request for the booking using the selected template revision, and sends Maya the signing invitation. The appointment is **Awaiting signature**. Repeated payment events reuse the same request and invoice.

_Proposed · Public booking and Stripe handoff_

![A public booking page shows time choices in CET, Maya’s details, the €120 total, and the signature deadline before the Stripe button.](assets/design-booking.png)

_Proposed · Payment received, Corely Sign request sent_

![Maya sees €120 received, the signature deadline, a link to open Corely Sign, and her invoice.](assets/design-awaiting-signature.png)

_Existing · The same stage in Corely Sign with a sample sent request_

![Corely Sign shows the request for Maya Chen, Waiting for signatures, invitation activity, and the expiry time.](assets/existing-sign-request-pending.png)

If the deadline passes first, Corely releases the slot, closes the pending Sign request, and starts the example policy’s full refund. Maya sees **Refund initiated** after the payment provider accepts the request and gets a confirmation when the refund completes.

_Proposed · Deadline passed, refund initiated_

![Maya sees that the slot has been released, a €120 refund has been initiated, and she can choose a new time.](assets/design-hold-expired.png)

## 4. Corely Sign completion confirms the booking

Maya opens the secure Corely Sign invitation from email. It opens the public signing page on the Backoffice host. She reviews the PDF, enters her signature, and selects **Sign and submit**. The recipient screen acknowledges receipt. Corely Sign verifies the signed PDF, and Alex’s request in Backoffice shows **Completed**.

_Existing · Client reviews and submits the signature in Corely Sign_

![Corely Sign shows the coaching agreement PDF beside Maya’s signature, with a Sign and submit button.](assets/existing-sign-recipient-confirm.png)

_Existing · Corely Sign acknowledges receipt of the signature_

![Corely Sign tells Maya her signature has been recorded.](assets/existing-sign-recipient-accepted.png)

_Existing · Corely Sign shows a verified completed request_

![Corely Sign shows Completed, Maya’s signature activity, and a Download sealed PDF button.](assets/existing-sign-request-completed.png)

In the proposed flow, a signature submitted by the deadline keeps the paid slot reserved while Corely Sign verifies the PDF. On verified completion, Booking confirms the matching appointment, links the sealed PDF to the client record, emails the booking confirmation and signed agreement, and schedules the preparation reminder. Booking applies that transition once to the active paid hold.

_Proposed · Booking confirmation after Corely Sign completes_

![Maya sees her confirmed appointment, the time of the upcoming prep reminder, and the signed agreement download.](assets/design-booking-confirmed.png)

| Verified event                                | Booking state      | What Corely sends                         |
| --------------------------------------------- | ------------------ | ----------------------------------------- |
| Stripe payment captured                       | Awaiting signature | Invoice and Corely Sign invitation        |
| Corely Sign completion with a valid paid hold | Confirmed          | Booking confirmation and signed agreement |
| Unsigned hold expires                         | Released           | Expiry notice and refund status           |

## 5. Client prepares and coach checks readiness

Maya opens the questionnaire from the prep email. Once she submits, Alex receives a notification and can read her answers in her CRM contact. Maya receives a working meeting link.

| Proposed · Prep questionnaire                                                                               | Proposed · Meeting link after submission                                                                |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| ![Maya’s phone shows a confirmed appointment and two preparation questions.](assets/design-preparation.png) | ![After submission, Maya sees her appointment time and a Join meeting button.](assets/design-ready.png) |

The existing CRM contact provides Maya’s identity and timeline. The proposed **Coaching** tab combines booking status, payment, the Corely Sign agreement, and questionnaires with earlier sessions on the same contact.

_Existing · CRM contact_

![Corely’s existing People record shows Maya’s name, email, and CRM timeline.](assets/existing-crm-contact.png)

_Proposed · One-page client record under CRM → People_

![Maya’s Coaching tab shows the next appointment, the ready status, linked payment and agreement details, session documents, and a completed November session.](assets/design-crm-client-record.png)

The **Next session** card changes as Maya moves through the workflow.

| State              | What Alex sees or does                                  |
| ------------------ | ------------------------------------------------------- |
| Awaiting signature | Check the deadline and open the agreement request.      |
| Preparation due    | See the questionnaire due time and whether it was sent. |
| Ready for session  | Read the prep answers and join the meeting.             |
| Debrief pending    | Check when the email is scheduled or when it was sent.  |

## 6. Coach completes the session and client follows up

After the call, Alex selects **Mark complete and add note**. Alex saves a private note, and the completion time starts the debrief timer. Twenty minutes later, Maya receives the debrief email.

_Proposed · Complete the session from the CRM contact_

![Alex enters a private note in a completion dialog that shows the 20-minute debrief delay.](assets/design-complete-session.png)

Maya submits the debrief and can open a secure download page. The PDF bundle contains the invoice, signed agreement, and her submitted questionnaires. Alex’s private note stays in the coach view.

| Proposed · Debrief form                                                                          | Proposed · Client document download                                                                                                        |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| ![Maya records her main takeaway and the next step she committed to.](assets/design-debrief.png) | ![Maya can download a PDF bundle of her invoice, signed agreement, prep answers, and debrief answers.](assets/design-client-documents.png) |

## 7. Returning client

When Maya books again, Corely verifies her identity and links the appointment to the same CRM contact. Alex can open the prior answers, debrief, and private note from the session history. Maya’s secure links expose her own client documents. Backoffice checks coach assignment and workspace access before returning private coaching records.
