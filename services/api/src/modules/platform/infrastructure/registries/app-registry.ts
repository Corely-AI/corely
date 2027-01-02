import { tasksAppManifest } from "../../../tasks/tasks.manifest";
import { requestsAppManifest } from "../../../requests/requests.manifest";
import { knowledgeAppManifest } from "../../../knowledge/knowledge.manifest";
import { peopleAppManifest } from "../../../people/people.manifest";
import { shiftsAppManifest } from "../../../shifts/shifts.manifest";
import { hiringAppManifest } from "../../../hiring/hiring.manifest";
import { assetsAppManifest } from "../../../assets/assets.manifest";
import { teamMeetingsAppManifest } from "../../../team-meetings/team-meetings.manifest";
import { learningAppManifest } from "../../../learning/learning.manifest";
import { initiativesAppManifest } from "../../../initiatives/initiatives.manifest";
import { budgetsAppManifest } from "../../../budgets/budgets.manifest";
import { signAppManifest } from "../../../sign/sign.manifest";
import { timeAppManifest } from "../../../time/time.manifest";
import { Injectable } from "@nestjs/common";
import type { AppManifest } from "@corely/contracts";
import type { AppRegistryPort } from "../../application/ports/app-registry.port";
import { coreAppManifest } from "../../core.manifest";
import { platformAppManifest } from "../../platform.manifest";
import { invoicesAppManifest } from "../../../invoices/invoices.manifest";
import { accountingAppManifest } from "../../../accounting/accounting.manifest";
import { crmAppManifest } from "../../../crm/crm.manifest";
import { portfolioAppManifest } from "../../../portfolio/portfolio.manifest";
import { issuesAppManifest } from "../../../issues/issues.manifest";
import { helpdeskAppManifest } from "../../../issues/helpdesk.manifest";
import { cmsAppManifest } from "../../../cms/cms.manifest";
import { expensesAppManifest } from "../../../expenses/expenses.manifest";
import { partyAppManifest } from "../../../party/party.manifest";
import { aiCopilotAppManifest } from "../../../ai-copilot/ai-copilot.manifest";
import { taxAppManifest } from "../../../tax/tax.manifest";
import { cashManagementAppManifest } from "../../../cash-management/cash-management.manifest";
import { billingAppManifest } from "../../../billing/billing.manifest";
import { salesAppManifest } from "../../../sales/sales.manifest";
import { workspacesAppManifest } from "../../../workspaces/workspaces.manifest";
import { purchasingAppManifest } from "../../../purchasing/purchasing.manifest";
import { rentalsAppManifest } from "../../../rentals/rentals.manifest";
import { websiteAppManifest } from "../../../website/website.manifest";
import { classesAppManifest } from "../../../classes/classes.manifest";
import { catalogAppManifest } from "../../../catalog/catalog.manifest";
import { importAppManifest } from "../../../import/import.manifest";
import { directoryAppManifest } from "../../../directory/directory.manifest";
import { bookingAppManifest } from "../../../booking/booking.manifest";
import { formsAppManifest } from "../../../forms/forms.manifest";
import { coachingEngagementsAppManifest } from "../../../coaching-engagements/coaching-engagements.manifest";
import { restaurantAppManifest } from "../../../restaurant/restaurant.manifest";
import { posAdminAppManifest } from "../../../pos/pos.manifest";
import { nailsPosAppManifest } from "../../vertical-packs/nails.manifest";
import { retailPosAppManifest } from "../../vertical-packs/retail.manifest";

/**
 * App Registry
 * Central registry for all app manifests
 * Manifests are loaded statically from each module
 */
@Injectable()
export class AppRegistry implements AppRegistryPort {
  private manifests = new Map<string, AppManifest>();

  constructor() {
    // TODO: Load manifests from each module
    // For now, this is empty - manifests will be registered via loadManifests()
    // or via a separate initialization
  }

  /**
   * Register an app manifest
   */
  register(manifest: AppManifest): void {
    this.manifests.set(manifest.appId, manifest);
  }

  /**
   * Get app manifest by ID
   */
  get(appId: string): AppManifest | undefined {
    return this.manifests.get(appId);
  }

  /**
   * List all registered apps
   */
  list(): AppManifest[] {
    return Array.from(this.manifests.values());
  }

  /**
   * Find apps that provide a specific capability
   */
  findByCapability(capability: string): AppManifest[] {
    return this.list().filter((manifest) => manifest.capabilities.includes(capability));
  }

  /**
   * Check if an app exists
   */
  has(appId: string): boolean {
    return this.manifests.has(appId);
  }

  /**
   * Load manifests (to be called during module initialization)
   * This method should be extended to import manifests from all modules
   */
  loadManifests(): void {
    // Core apps
    this.register(coreAppManifest);
    this.register(platformAppManifest);

    // Invoices App - imported from module manifest
    this.register(invoicesAppManifest);
    this.register(accountingAppManifest);

    // CRM App
    this.register(crmAppManifest);

    // Portfolio App
    this.register(portfolioAppManifest);

    // Issues App
    this.register(issuesAppManifest);
    this.register(helpdeskAppManifest);

    // CMS App
    this.register(cmsAppManifest);

    this.register(expensesAppManifest);
    this.register(partyAppManifest);
    this.register(aiCopilotAppManifest);
    this.register(taxAppManifest);
    this.register(cashManagementAppManifest);
    this.register(billingAppManifest);
    this.register(salesAppManifest);
    this.register(workspacesAppManifest);
    this.register(purchasingAppManifest);
    this.register(rentalsAppManifest);
    this.register(websiteAppManifest);
    this.register(classesAppManifest);
    this.register(catalogAppManifest);
    this.register(importAppManifest);
    this.register(directoryAppManifest);
    this.register(bookingAppManifest);
    this.register(peopleAppManifest);
    this.register(tasksAppManifest);
    this.register(requestsAppManifest);
    this.register(shiftsAppManifest);
    this.register(timeAppManifest);
    this.register(hiringAppManifest);
    this.register(assetsAppManifest);
    this.register(teamMeetingsAppManifest);
    this.register(learningAppManifest);
    this.register(initiativesAppManifest);
    this.register(budgetsAppManifest);
    this.register(knowledgeAppManifest);
    this.register(signAppManifest);
    this.register(formsAppManifest);
    this.register(coachingEngagementsAppManifest);
    this.register(restaurantAppManifest);
    this.register(posAdminAppManifest);
    this.register(nailsPosAppManifest);
    this.register(retailPosAppManifest);
  }
}
