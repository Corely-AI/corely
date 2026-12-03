# CRM reference license audit

Corely Community is AGPL-3.0-only under its [LICENSE](../../../LICENSE).
The [Twenty root license](https://github.com/twentyhq/twenty/blob/7c12ee0fc66233679778ac97d7e5ca6b16d1ea95/LICENSE)
describes the AGPLv3 default, package exceptions and commercial markings. This audit covers source
selection at the pinned release. Consult the license text for actual distribution terms.

| Source location                                                                                | Observed terms                                                                                                              | Decision                                                                                                                         |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `twenty-front`, `twenty-server`, `twenty-e2e-testing`                                          | Frontend inherits root default. Server and E2E manifests declare AGPL-3.0. Commercial-marked files are separately licensed. | Use as behavioral reference. No direct source-line reuse selected.                                                               |
| `twenty-sdk`, `twenty-client-sdk`, `twenty-shared`, `twenty-ui`, CLI and application generator | Root identifies these as MIT exceptions. SDK, shared and UI package licenses and manifests were checked.                    | Pin and check headers, bundled sources, transitive imports and notices if an individual utility is selected.                     |
| `twenty-apps`                                                                                  | Root identifies app packages as MIT exceptions. Included dependency and asset terms can differ.                             | No app package reuse selected.                                                                                                   |
| Files headed `@license Enterprise`                                                             | Separate commercial terms. The scan found examples in record sharing, row-level permission helpers and event-log retention. | Exclude code, derivatives and any changes that bypass license checks. Independently define Corely permission and audit behavior. |
| Twenty product imagery, marks, fonts and other assets                                          | Rights depend on the material. The server DPA PDF font directory includes a separate license.                               | Exclude upstream branding, assets and fonts. Continue with Corely's existing assets and design tokens.                           |

The upstream application-interface exception covers eligible applications that use specified Twenty
interfaces. The initiative uses independent Corely implementations. Were upstream implementation to
be incorporated, evaluate the actual license and scope of each file, preserve notices, and review
AGPL corresponding-source obligations for distribution and network interaction under the applicable
terms.

The [reuse ledger](./twenty-source-reuse.md) records introduced third-party material. This audit did
not select an upstream dependency. If a later ticket adds one, check the exact package version,
lockfile-resolved transitive licenses, asset terms and required notices before merging.
Corely's [existing licensing policy](../../devops/licensing.md) remains the maintained reference.
