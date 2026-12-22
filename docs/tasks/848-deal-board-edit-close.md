# #848 Edit and close Deals on the board

[Issue #848](https://github.com/Corely-AI/corely/issues/848) is part of [#838](https://github.com/Corely-AI/corely/issues/838). Branch `848-deal-board-edit-close` targets `development`.

The action menu on an eligible deal opens the existing cell editors for title, amount, probability and expected close date. Mark Won, Mark Lost and a drop into either outcome column use the same confirmation dialog. Cancel leaves the record and position unchanged. Confirm checks the version captured when the dialog opened and delegates to the existing outcome commands. The existing loss policy still validates the reason.

The board retains open-stage drag and keyboard moves. Archived or retired stages and closed deals do not expose card edits. The backend applies the same active-stage rule to the existing field edit command.
