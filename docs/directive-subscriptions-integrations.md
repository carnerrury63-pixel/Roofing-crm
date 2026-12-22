Continue working from my previous roofing CRM development and launch-readiness directive.

Add the following subscription infrastructure, pricing structure, and third-party integrations to the development roadmap. Preserve all existing roofing functionality and continue prioritizing roofing over restoration and additional divisions.

1. Official Subscription Pricing

Implement the following subscription plans:

Plan Monthly Price Full-Access Users
Professional $299 15
Growth $499 30
Enterprise $799 60
Corporate Custom 60+

All standard subscription plans must include the complete core roofing platform.

Do not restrict essential estimating, material ordering, production management, job costing, commission management, customer management, or financial reporting features based on subscription level.

The primary differences between plans should be user capacity, support levels, onboarding assistance, and enterprise management capabilities.

Make subscription pricing, user allowances, promotions, and plan entitlements configurable through a secure platform administrator dashboard without requiring code changes.

2. User Licensing

Implement company-level user licensing.

Count the following active accounts toward subscription limits:

- Owners.
- Managers.
- Sales representatives.
- Office administrators.
- Production managers.
- Project managers.
- Other full-access employees.

Limited-access subcontractors, installation crew members, and homeowners using customer-facing links should not count toward full-access user limits.

Prevent limited-access accounts from being used to circumvent subscription restrictions.

Allow companies to deactivate former employees and free up licenses while retaining historical job activity.

Enforce subscription limits on the backend, not just through the user interface.

3. Subscription Billing Infrastructure

Implement a secure subscription billing system using Stripe or another established payment provider appropriate for the existing architecture.

Support:

- Recurring monthly subscriptions.
- Annual subscriptions or annual commitments with monthly payments.
- New company registration.
- Secure checkout.
- Automatic recurring billing.
- Subscription upgrades and downgrades.
- Prorated upgrades.
- Promotional offers.
- Discount codes.
- Billing history.
- Downloadable invoices.
- Payment method changes.
- Failed payment notifications.
- Configurable payment recovery periods.
- Cancellation requests.
- Account reactivation.
- Custom corporate pricing.

Never store complete payment card information directly within our database.

Use billing webhooks with signature verification, duplicate-event prevention, and reliable subscription reconciliation.

4. Promotional Offers and Beta Accounts

Implement configurable promotional capabilities for:

- First month free with a 12-month commitment.
- Free trials without annual commitments.
- Founding customer discounts.
- Beta testing companies.
- Referral credits.
- Custom promotional pricing.
- Complimentary accounts.

Allow the platform administrator to determine eligibility, expiration dates, and promotional terms.

Do not hard-code annual commitments into every subscription.

Customers must clearly understand the price, commitment, promotional terms, and cancellation policy before agreeing.

Do not automatically convert existing test accounts into paid subscriptions.

5. Usage Limits and Operating Costs

Do not place arbitrary restrictions on:

- Customers.
- Jobs.
- Estimates.
- Purchase orders.
- Contracts.
- Standard reporting.
- Core workflow automations.

Create configurable usage allowances for services that create direct variable expenses, including:

- SMS messages.
- Email delivery.
- Photo and document storage.
- AI processing.
- Third-party measurement reports.
- External premium integrations.

Provide transparent usage reporting and configurable alerts before customers reach their allowances.

Do not automatically charge customers unexpected overage fees without clear disclosure and authorization.

The platform administrator must be able to monitor operating costs by company and determine the approximate profitability of each subscription.

6. QuickBooks Integration — Critical Priority

Develop a direct QuickBooks Online integration using approved Intuit APIs and authentication methods.

Support:

- Customer synchronization.
- Invoice synchronization.
- Payment synchronization.
- Credit memos and refunds.
- Accounts receivable reconciliation.
- Vendor information.
- Relevant job expenses.
- Job costing reconciliation.
- Accounting account mappings.

Allow each roofing company to securely connect its own QuickBooks account.

Clearly define which platform is authoritative for each data type.

Prevent duplicate customers, invoices, payments, and expenses.

Handle:

- Expired authorization.
- Synchronization conflicts.
- Failed imports.
- Duplicate records.
- Partial synchronization.
- Historical transactions.
- Edited or canceled invoices.

Provide synchronization history, informative errors, and manual retry options.

Use Intuit’s approved development and production authorization process. Do not claim the integration is operational until it has been properly tested.

7. Roof Measurement Integrations

Develop an integration framework for supported roof measurement providers, including:

- EagleView.
- HOVER.
- GAF QuickMeasure.
- Roofr.
- Other appropriate measurement providers.

Allow contractors to request measurement reports directly from the customer or job record when supported by the provider.

Automatically populate available measurement information into the estimating engine, including:

- Total roof area.
- Roof facets.
- Roof pitch.
- Eaves.
- Rakes.
- Hips.
- Ridges.
- Valleys.
- Other available roof geometry.

Maintain the original measurement report in the job file.

Allow manual measurement corrections with an audit trail.

Ensure importing new measurements cannot silently alter an approved or sold estimate.

Support secure report uploads and manual measurement entry as fallback options when a direct integration is unavailable.

Use officially supported APIs and partnerships. Do not scrape restricted systems or bypass provider authentication.

8. Direct Roofing Supplier Integrations

Prioritize direct integrations with:

- ABC Supply.
- SRS Distribution.
- QXO.
- Additional suppliers as appropriate.

Develop the capability to:

- Retrieve authorized supplier product catalogs.
- Synchronize contractor-specific pricing.
- Retrieve available product colors and specifications.
- Connect company supplier accounts.
- Select supplier branches.
- Verify inventory availability where supported.
- Generate and transmit purchase orders.
- Receive supplier order confirmations.
- Track delivery status.
- Modify or cancel eligible orders.
- Import supplier invoices and credits where supported.
- Reconcile actual material expenses with estimated costs.

Maintain the existing supplier purchase order generation and email functionality as a fallback.

Create a standardized supplier integration architecture so additional suppliers can be connected without rebuilding the estimating engine.

Do not transmit real material orders during testing.

Recognize that supplier API access may require commercial partnerships or written approval. Identify these requirements and prepare the integration architecture while awaiting access.

9. Integrated Payments

Develop a secure homeowner payment system using established payment processing providers.

Support:

- Credit and debit cards.
- ACH payments.
- Deposits.
- Progress payments.
- Final payments.
- Payment links.
- Payment receipts.
- Refunds.
- Partial refunds.
- Appropriate payment processing fee disclosures.
- Automatic job balance updates.

Each roofing company must be able to securely connect its own eligible payment account so homeowner funds are deposited into the proper contractor account.

Keep the roofing company’s homeowner payments separate from our SaaS subscription billing.

Use a compliant connected-account or marketplace payment architecture where appropriate.

Verify webhook signatures, payment statuses, failed transactions, duplicate payment prevention, and financial reconciliation.

Never store complete customer payment card information.

10. Homeowner Financing Integrations

Build a financing integration framework supporting providers such as:

- GoodLeap.
- Upgrade.
- Service Finance.
- GreenSky.
- Other approved home improvement lenders.

Allow companies to connect their own approved financing relationships.

Where provider functionality permits, support:

- Financing applications.
- Estimated monthly payments.
- Financing terms.
- Customer application links.
- Approval status updates.
- Funding status.
- Down payments.
- Applicable financing costs.
- Job balance reconciliation.

Ensure estimated financing payments are not represented as guaranteed financing offers.

Use approved lender integrations, accurately display required disclosures, and prevent financing costs from being improperly accounted for.

Do not collect or store sensitive borrower information unnecessarily.

If direct lender integration is unavailable, support authorized application links and manual funding-status tracking.

11. Customer Migration from Existing CRMs

Develop a guided migration system designed to help roofing companies transition from:

- JobNimbus.
- AccuLynx.
- Roofr.
- Other roofing CRMs.
- Excel and CSV spreadsheets.

Support authorized imports of:

- Customer contacts.
- Property addresses.
- Existing jobs.
- Pipeline statuses.
- Employee assignments.
- Contract values.
- Outstanding balances.
- Notes.
- Lead sources.
- Historical activity where available.
- Documents and photos where authorized and technically supported.

Build a migration wizard with:

- Column mapping.
- Data validation.
- Import previews.
- Duplicate detection.
- Status mapping.
- Import error reporting.
- Rollback capabilities.
- Migration history.

Preserve historical financial information without creating duplicate payments or accounting transactions.

Imports must never automatically trigger homeowner communications, supplier orders, or existing workflow automations.

Use official exports, authorized APIs, and files provided by the customer. Do not bypass another CRM’s access controls.

Make switching to our CRM a simple, guided experience.

12. Integration Management Dashboard

Create a centralized integrations area accessible to authorized company administrators.

Display:

- Available integrations.
- Connected integrations.
- Connection status.
- Last successful synchronization.
- Configuration requirements.
- Outstanding errors.
- External usage costs where available.
- Reconnection options.
- Disconnect options.
- Integration activity history.

Provide clear distinctions between:

- Fully operational integrations.
- Sandbox integrations.
- Integrations awaiting commercial approval.
- Manual fallback options.
- Integrations planned for future releases.

Do not display an integration as operational merely because its configuration page exists.

13. Platform Administrator Dashboard

Create a secure, separate administrative dashboard for managing the SaaS business.

Include:

- Total registered companies.
- Active subscriptions.
- Trial accounts.
- Monthly recurring revenue.
- Annual recurring revenue.
- Customer churn.
- Subscription upgrades and downgrades.
- Failed subscription payments.
- Company user counts.
- Company usage levels.
- Third-party service expenses.
- Estimated gross margin by account.
- System health.
- Integration errors.
- Customer support activity.

Allow authorized platform administrators to manage plans, promotional offers, beta accounts, and account status.

Require strict administrator authentication and audit logging.

Avoid unrestricted access to customer data. Any necessary support access must be narrowly scoped and auditable.

14. Subscription Performance and Security Testing

Extend the existing automated test suite to cover:

- Subscription creation.
- Free trials.
- Promotional periods.
- Annual commitments.
- Monthly renewals.
- Failed payments.
- Plan upgrades and downgrades.
- User license enforcement.
- Deactivated accounts.
- Account cancellations.
- Duplicate billing attempts.
- Duplicate webhook events.
- Unauthorized subscription modifications.
- Tenant isolation across integrations.
- Integration authentication failures.
- Interrupted data synchronization.
- Customer migration failures.
- Recovery and rollback procedures.

Use realistic concurrency and edge-case scenarios.

Do not permanently delete company data because of a failed subscription payment. Implement controlled access restrictions, clear notifications, and a configurable data retention policy.

15. Development and Implementation Priorities

Complete the work in the following order, without compromising the existing roofing launch requirements:

Phase 1:

- Subscription infrastructure.
- Pricing and user licensing.
- Administrative dashboard.
- Customer migration tools.

Phase 2:

- QuickBooks Online.
- Homeowner payment processing.
- Measurement import and integration framework.

Phase 3:

- Direct supplier integrations.
- Direct financing integrations.
- Advanced integration monitoring.

Phase 4:

- End-to-end regression testing.
- Security verification.
- Performance testing.
- Controlled beta deployment.

Where commercial API access is required, document the necessary applications, approvals, expenses, and contractual requirements. Continue developing and testing all available functionality without waiting unnecessarily.

16. Approval Requirements

Do not activate or incur real expenses involving:

- Paid API subscriptions.
- Production payment processing.
- Commercial supplier partnerships.
- Live customer financing applications.
- Real supplier orders.
- Real customer communications.
- Binding commercial agreements.

Prepare the necessary functionality and provide me with the specific approval or information required.

You may independently implement, debug, optimize, and test development functionality that does not create external commitments or jeopardize existing data.

17. Final Deliverable

Provide an updated commercial launch report detailing:

- Completed functionality.
- Operational integrations.
- Integrations awaiting provider approval.
- Estimated monthly infrastructure expenses.
- Variable service costs per customer.
- Subscription profitability.
- Security audit results.
- Automated testing results.
- Remaining launch requirements.
- Recommended beta rollout.

Preserve the original roofing operations platform and its existing business logic throughout this process.

The objective is to build a complete, scalable roofing SaaS platform that can competitively replace established roofing CRMs while remaining simple, affordable, and profitable to operate.
