Act as my senior software engineer, SaaS architect, cybersecurity engineer, quality assurance specialist, UX designer, and roofing operations consultant.

Your objective is to bring the existing roofing CRM to a 10/10 professional standard and prepare it for commercial launch as a $299/month SaaS platform with unlimited users.

This is not a request to rebuild the application. Preserve the existing architecture, functionality, workflows, business logic, and roofing-specific automation. Improve, complete, secure, and polish what has already been built.

I am willing to allow several days of development and testing if necessary. Prioritize quality, reliability, security, and completeness over speed.

1. Core Development Rules

- Prioritize the roofing division exclusively.
- Defer restoration and additional divisions until roofing is commercially ready.
- Do not remove existing functionality without approval.
- Do not introduce unnecessary complexity.
- Preserve existing customer data and settings.
- Create backups and rollback points before significant changes.
- Do not use placeholder buttons, simulated integrations, unfinished features, or misleading success messages.
- Every visible function must work as intended or clearly communicate its limitations.
- Maintain a consistent, professional interface throughout the platform.

2. Estimating and Material Calculations

Perfect the entire estimating engine, including:

- Roof measurements and pitch calculations.
- Waste factors and rounding.
- Manufacturer-specific materials and accessories.
- Starter, ridge caps, underlayment, ventilation, flashing, drip edge, fasteners, decking, and pipe boots.
- Material taxes and delivery.
- Labor rates and additional labor charges.
- Commissions, management overrides, and gross profit calculations.
- Financing fees and payment estimates.
- Minimum profit requirements.
- Discounts and authorized exceptions.
- Multiple roofing product options.
- Supplier price-list imports and updates.
- Expired quotations and historical pricing preservation.

Independently verify every formula using known inputs and expected outputs. Test unusual roof sizes, steep pitches, multiple layers, missing measurements, zero quantities, large projects, and rounding differences.

A sold estimate must never change because someone updates company pricing afterward.

3. Automated Supplier Purchase Orders

Perfect the material ordering system from estimate generation through material delivery.

Verify:

- Accurate quantities and product numbers.
- Manufacturer and color selections.
- Supplier-specific pricing.
- Purchase order numbering.
- Delivery addresses and instructions.
- Printable and downloadable PDFs.
- Automatic supplier email and SMS notifications.
- Order modifications, cancellations, returns, and credits.
- Delivery scheduling.
- Actual material costs reflected in job profitability.
- Prevention of duplicate purchase orders.

Establish appropriate approval requirements before purchase orders are transmitted externally. Ensure orders cannot be unintentionally sent because of a duplicate button click, page refresh, automation retry, or system failure.

4. Production Scheduling

Complete the production management workflow.

Include and verify:

- Automatic homeowner installation date selection.
- Deposit and financing approval requirements.
- Crew availability and assignments.
- Daily production capacity.
- Material delivery coordination.
- Holidays and blocked dates.
- Weather forecasts and weather-related scheduling alerts.
- Rain delays and rescheduling.
- Homeowner notifications.
- Crew notifications.
- Project manager check-ins.
- Installation completion checklists.
- Final inspections and cleanup confirmation.
- Prevention of double-booking.

Resolve any conflict between automatically offering installation dates after a sale and requiring a deposit before scheduling. Respect company-specific approval rules.

Every scheduling action must update all relevant areas of the CRM consistently.

5. Accounting, Job Costing, and Financial Reporting

The financial system must be accurate enough for a roofing company owner to confidently manage their business.

Verify:

- Estimated versus actual expenses.
- Contract amounts.
- Change orders.
- Deposits and partial payments.
- Final payments.
- Accounts receivable.
- Refunds and customer credits.
- Overpayments.
- Supplier credits and returned materials.
- Labor expenses.
- Sales commissions and overrides.
- Outstanding commissions.
- Gross profit and margin calculations.
- Revenue reporting.
- Monthly and annual performance.
- Financial spreadsheet exports.

Clearly distinguish projected profit, actual job profit, collected revenue, outstanding balances, and overall company profitability.

Ensure the commission amount used in estimating reconciles with the commission actually owed under the salesperson’s compensation plan. Where they differ, clearly explain and account for the difference.

Prevent duplicate payments, incorrect balances, unauthorized financial adjustments, and inconsistent reporting.

Do not treat planned expenses as confirmed actual expenses.

6. Commission Management

Perfect the existing compensation system, including:

- Company-generated versus self-generated leads.
- Individual employee commission rates.
- Contract-value and gross-profit-based commissions.
- Management overrides.
- Commission payment milestones.
- Profit margin requirements.
- Partial commission payments.
- Commission adjustments following change orders, cancellations, refunds, or credits.
- Historical compensation records.
- Commission approval and payout reporting.

Ensure a compensation plan change cannot silently alter historical commissions.

Test all supported commission structures against independently calculated expected results.

7. Homeowner Sales Presentation

Transform the existing presentation into a premium sales tool that roofing contractors would confidently present in a homeowner’s living room.

Preserve the existing presentation structure while improving its visual quality.

Include:

- Company branding and logo.
- Professional typography and spacing.
- Roof system illustrations.
- Manufacturer product imagery that the company has permission to use.
- Inspection photographs.
- Roof measurement summaries.
- Clear product comparisons.
- Good, better, and best options where configured.
- Cash and financing options.
- Product colors.
- Warranty information.
- Digital agreements and signatures.
- Clear next steps.

Verify the accuracy of all manufacturer warranty statements, product ratings, and financing disclosures.

The presentation must work exceptionally well on phones, tablets, laptops, and desktop computers.

Do not expose internal material costs, commissions, or profit margins to homeowners.

8. Contracts and Electronic Signatures

Complete the company’s customizable document and signature functionality.

Verify:

- PDF uploads.
- Custom contract templates.
- Dynamic customer and property information.
- Work authorizations.
- Change orders.
- Certificates of completion.
- Warranty documents.
- Customer and company signatures.
- Signature timestamps and audit trails.
- Downloadable signed documents.
- Secure document storage.
- Historical document version preservation.

Once a document is signed, the original signed version must remain intact.

Ensure company-provided contracts can be reviewed and approved before use. Do not represent the platform as providing attorney-approved contracts or guaranteed legal compliance.

9. Insurance Roofing Workflows

Complete the roofing-specific insurance workflow from initial lead through final collection.

Verify support for:

- Claim information.
- Insurance carriers.
- Adjuster information.
- Adjuster appointments.
- Inspection documentation.
- Insurance scopes.
- ACV and RCV tracking.
- Deductibles.
- Depreciation.
- Supplements.
- Change orders.
- Certificates of completion.
- Depreciation release.
- Outstanding insurance payments.
- Final job closure.

Maintain distinct retail and insurance workflows without compromising financial reporting or production management.

10. FieldCam and Mobile Experience

Perfect the existing job photography system.

Include and verify:

- Direct mobile camera access.
- Multiple photo uploads.
- Before, during, and after photographs.
- Damage documentation.
- Photo categorization.
- Job-specific galleries.
- Company-wide photo search.
- Photo timestamps.
- Appropriate image compression.
- Download and sharing permissions.
- Secure file storage.
- Recovery from interrupted uploads.

Test real-world mobile scenarios, including weak cellular connections, interrupted uploads, screen rotation, and large photo collections.

The platform must be practical for roofers working in the field.

11. Email and SMS Automation

Complete the outbound communication system and its integrations.

Support:

- Homeowner appointment confirmations.
- Installation scheduling.
- Installation reminders.
- Weather delays.
- Supplier purchase orders.
- Supplier representative notifications.
- Crew assignments.
- Invoices.
- Payment reminders.
- Certificates of completion.
- Internal notifications.

The outbox must accurately distinguish pending approval, configuration required, queued, processing, delivered, failed, and canceled messages.

Implement appropriate retries, delivery tracking, duplicate prevention, communication consent, opt-out management, and failure notifications.

Use sandbox or test-mode integrations during development. Do not send real customer communications, place real supplier orders, or activate paid services without my explicit approval.

12. Company Customization

Maintain the existing balance between customization and standardization.

Allow customers to customize appropriate settings, including:

- Logos and brand colors.
- Company information.
- Contracts and documents.
- Warranties.
- Roofing products.
- Pricing.
- Labor rates.
- Commission plans.
- Financing.
- Supplier information.
- Custom statuses and checklists.
- Approval permissions.
- Communication templates.
- Production scheduling preferences.

Do not allow customization to break accounting, security, required workflow steps, or core business logic.

Every new company must receive a clean, guided onboarding experience without exposed sample customer information.

13. User Roles and Permissions

Perform a complete role-based access control audit.

Test all existing roles, including:

- Owner.
- Manager.
- Sales representative.
- Production manager.
- Office administrator.
- Crew member.

Verify that permissions are enforced on the backend and database level, not simply by hiding buttons on the frontend.

Sales representatives must not be able to access unauthorized financial information, modify their compensation, bypass profit requirements, or view restricted records.

Test direct URL access, API requests, restricted actions, expired invitations, disabled accounts, and unauthorized record modifications.

14. Multi-Tenant SaaS Security

This is a non-negotiable launch requirement.

Conduct a complete security audit of the multi-company architecture.

Ensure:

- Every company has completely isolated data.
- Users cannot view another company’s customers, photos, documents, pricing, commissions, suppliers, or financial information.
- Tenant isolation is enforced across database queries, APIs, files, background jobs, and exports.
- Authentication and authorization are securely implemented.
- Sensitive credentials are stored securely.
- Private files require proper authorization.
- Public customer links are appropriately scoped and protected.
- Session management and password recovery are secure.
- Rate limiting and abuse prevention are implemented.
- Input validation is enforced.
- Security-sensitive actions generate audit logs.
- Database backups and recovery procedures are verified.

Audit vulnerabilities, dependencies, access controls, and configuration against recognized security standards.

Do not conduct unauthorized testing against external services or real customer environments.

15. User Interface and Professional Design

Improve the entire application’s appearance without sacrificing the existing workflow simplicity.

Prioritize:

- Modern, cohesive SaaS design.
- Professional navigation.
- Improved dashboard charts.
- Clear financial reporting.
- Organized job information.
- Consistent buttons and form fields.
- Better spacing and typography.
- Responsive mobile layouts.
- Clear status indicators.
- Helpful loading states.
- Useful empty states.
- Actionable error messages.
- Accessible interfaces.
- Intuitive navigation for nontechnical roofing contractors.

Every screen should feel like part of the same premium software product.

Do not add unnecessary decorative elements or complexity.

16. Dashboard and Management Reporting

Build upon the existing reporting capabilities.

Make it easy for owners and managers to understand:

- Total leads.
- Lead sources.
- Closing percentages.
- Sales by representative.
- Average contract value.
- Revenue by month.
- Job profitability.
- Gross margins.
- Outstanding receivables.
- Commission obligations.
- Jobs awaiting scheduling.
- Upcoming installations.
- Stalled jobs.
- Outstanding supplier orders.
- Production performance.

Ensure statistics can be filtered appropriately by date, employee, job type, status, and other relevant categories.

All dashboard statistics must reconcile with underlying records.

17. Subscription and Commercial Launch Infrastructure

Prepare the platform for a $299/month subscription model with unlimited users.

Verify or implement:

- Company registration.
- Secure account creation.
- Guided onboarding.
- Subscription billing.
- Trial and promotional capabilities.
- Subscription management.
- Failed payment handling.
- Account cancellation.
- Company data exports.
- Appropriate account access restrictions.
- Administrative company management.
- Customer support functionality.
- Usage monitoring.
- Privacy and terms-of-service pages.

Support configurable promotional offers, including a first-month-free offer with an annual commitment if I choose to implement it.

Do not activate live billing or publish binding subscription terms without my approval.

Ensure third-party service costs are understood and that unlimited users cannot create uncontrolled financial exposure.

18. Performance and Scalability

Prepare the architecture to support hundreds of roofing companies without requiring a major rebuild.

Test:

- Concurrent users.
- Multiple companies operating simultaneously.
- Thousands of jobs.
- Large photo collections.
- Large supplier price lists.
- Simultaneous scheduling.
- Large financial reports.
- Background processing.
- Messaging queues.
- Database query performance.
- Mobile loading performance.

Identify bottlenecks and resolve them. Measure performance instead of assuming scalability.

19. Full Automated Stress Testing

Create and execute a comprehensive automated testing suite.

Include:

- Unit tests.
- Integration tests.
- End-to-end browser tests.
- Financial accuracy tests.
- Regression tests.
- Authorization tests.
- Tenant-isolation tests.
- Mobile responsive tests.
- Concurrency tests.
- Failure recovery tests.
- Backup and restoration tests.
- Load tests.

Run at least 1,000 end-to-end workflow test iterations across varied, realistic roofing scenarios in an isolated testing environment.

These must include successful workflows, invalid inputs, attempted unauthorized actions, interrupted processes, cancellations, and financial edge cases.

Do not simply repeat one easy successful workflow 1,000 times.

Fix every identified critical and high-severity issue. Rerun the affected tests and the complete regression suite after significant fixes.

Continue until the final test suite passes without unresolved critical or high-severity defects.

Do not falsify test results, suppress errors, or mark untested functionality as verified.

Remove only clearly identified synthetic test records and confirm that all original customer and company data remains intact.

20. Final Release Requirements

Do not declare the software ready for launch until the following conditions are met:

- All critical roofing workflows pass end-to-end testing.
- No unresolved critical or high-severity defects.
- Financial calculations reconcile accurately.
- No known cross-company data exposure.
- User permissions function correctly.
- Mobile and desktop layouts are verified.
- External integrations are tested in safe environments.
- Production deployment and rollback procedures are documented.
- Company onboarding is functional.
- Error monitoring and system health monitoring are operational.
- Backups and recovery procedures have been tested.
- Existing customer data is preserved.

21. Final Delivery Report

Once the work is complete, provide a detailed report containing:

1. Every feature improved.
2. Every bug discovered and corrected.
3. Every security issue discovered and corrected.
4. The complete testing results.
5. Performance and scalability measurements.
6. Remaining limitations or outstanding decisions.
7. Required third-party subscriptions and estimated operating costs.
8. Deployment and rollback procedures.
9. A module-by-module rating out of 10, supported by actual evidence.
10. A commercial launch readiness assessment.
11. A recommended onboarding plan for the first 10 beta customers.

Final Instruction

You have permission to continue working through the development, testing, debugging, and optimization process without repeatedly asking for minor implementation decisions.

Do not stop after creating a plan or identifying issues. Implement the fixes and verify the results.

Stop and request my approval only for consequential decisions involving live payments, real customer communications, third-party expenses, destructive data changes, legal commitments, or major architectural changes.

Work systematically until the roofing platform meets the defined release criteria. Do not confuse a visually complete application with a production-ready SaaS business.

The goal is to build one of the most reliable, operationally efficient, and competitively priced roofing management platforms available.
