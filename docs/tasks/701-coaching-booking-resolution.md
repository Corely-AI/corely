# 701 Confirm or release a paid coaching booking

Corely Sign supplies the trusted signer acceptance time and the completed artifact hash. Booking applies its existing resource lock and occupancy checks while the Coaching transaction updates the scoped engagement. The verification grace ends 15 minutes after the signature deadline or one minute before the session, whichever comes first.

The release workflow queues a full Stripe refund with a payment-specific replay key. The verified client receipt shows whether the refund was requested, completed, or needs attention. Clients can request a fresh receipt link using the original email after the first verification expires. The event audit links the refund and original invoice. Paid invoices currently require an authorized accounting correction because the existing cancellation use case rejects invoices with recorded payments.

The draft requires a configured database, Stripe test account and mail delivery to exercise signature, release and refund ordering end to end.

## Booking receipt review

The existing Backoffice receipt was rendered in Chromium with synthetic responses. Desktop confirmation at 1280 × 800 and a completed refund at 390 × 844 are shown below. The mobile refund-needs-attention text was checked in the same run.

![Confirmed booking on desktop](assets/701-coaching-booking-resolution/confirmed-desktop.png)

![Completed refund on mobile](assets/701-coaching-booking-resolution/refund-mobile.png)
