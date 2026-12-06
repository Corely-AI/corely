# 701 Confirm or release a paid coaching booking

Corely Sign supplies the trusted signer acceptance time and the completed artifact hash. Booking applies its existing resource lock and occupancy checks while the Coaching transaction updates the scoped engagement. The verification grace ends 15 minutes after the signature deadline or one millisecond before the occupied interval starts (including any preparation buffer), whichever comes first. The resulting expiry itself is exclusive. With no buffer and a noon start, a signature accepted on time can still be verified at 11:59:30 if the 15-minute grace reaches that time.

The release workflow queues a full Stripe refund with a payment-specific replay key. It checks pending refunds by their provider reference and retries terminal attempts under a key derived from the failed reference. A full refund reported by Stripe before the capture is recorded releases the provisional hold without starting signing. The verified client receipt shows whether the refund was requested, completed, or needs attention. Clients can request a fresh receipt link using the original email after the first verification expires. The event audit links the refund and original invoice. Paid invoices currently require an authorized accounting correction because the existing cancellation use case rejects invoices with recorded payments.

The draft requires a configured database, Stripe test account and mail delivery to exercise signature, release and refund ordering end to end.

## Booking receipt review

The existing Backoffice receipt was rendered in Chromium with synthetic responses. Desktop confirmation at 1280 × 800 and a completed refund at 390 × 844 are shown below. The mobile refund-needs-attention text was checked in the same run.

![Confirmed booking on desktop](assets/701-coaching-booking-resolution/confirmed-desktop.png)

![Completed refund on mobile](assets/701-coaching-booking-resolution/refund-mobile.png)

The review follow-up verified that the receipt shows a completed refund for a booking that remains confirmed at 1280 × 900 in Chromium with a synthetic API response.

[Confirmed booking and completed refund on desktop](assets/701-coaching-booking-resolution/confirmed-refund-desktop.png)
