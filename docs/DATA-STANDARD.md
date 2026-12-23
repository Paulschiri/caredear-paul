# Compared with the NHS data standard

England has a **Minimum Operational Data Standard (MODS)** for digital social care records, published by NHS England as DAPB4102. It says which classes of information a care provider's system should be able to hold. This page compares it with Caredear Paul.

**How far this goes.** It compares the classes of data named in the [published guidance](https://standards.nhs.uk/published-standards/adult-social-care-digital-social-care-record-minimum-operational-data-standard-mods), read on 22 December 2026. It does not compare every field, format and code. That is needed before a real home uses this, and before anyone claims that it meets the standard. Nobody should claim that today.

| Class in the standard | Here | Gap |
| --- | --- | --- |
| Person receiving care | `people`, `residents` | No sex or gender, ethnicity, religion, language, marital status, or communication needs as fields. They are words in the "about me" and communication plans |
| GP practice, local authority | `contacts` with a role | No practice code or council code |
| Care provider | `config.yaml`, `sites` | No CQC location number |
| Personal contacts, unpaid carers | `contacts` | "Unpaid carer" is a role name, not a type |
| Proxy: attorney or deputy | `resident_authorities` with a check | Does not record whether the attorney may refuse life-sustaining treatment |
| Needs assessment | `assessments` (`pre_admission`) | Needs, risks and strengths are text for each area, not separate records |
| Risk assessment | `assessments` with score and band | No separate risk list |
| Mental capacity assessment | `assessments` (`capacity`), plan area | The decision it is about is text. Not linked to the consent it leads to |
| About me | Plan area `about_me` | Does not follow the PRSB headings |
| Care and support plan | `care_plans`, `care_plan_versions` | No separate goals and instructions |
| Contingency plan, end of life plan | Plan area `end_of_life` | No contingency plan area |
| Instructions, activities, actions | Not built | Comes with charts and care tasks |
| Observations: daily living, wishes, preferences | `care_entries` | Daily notes only. No coded observations |
| Allergies | `residents.allergies` | Text, not coded (no SNOMED CT) |
| Incidents, safeguarding concerns | `incidents`, `incident_entries`, `care_notices` | Kinds and harm are the home's own words, not coded. Not checked against the standard's lists |
| Alerts | Not built | Planned with charts |
| Admission and discharge | `work_items`, `stays` | No coded reason for discharge |
| Occupancy | `v_care_rooms` | None at this level |
| Reviews | `checks`, `obligations` | None at this level |
| Consent | `care_consents` | None at this level |
| Legal: DoLS | `checks` | The authorisation's conditions are a note |
| Documents | `files` | No document type codes |
| Audit: who created, changed and approved | `audit_log`, `recorded_by`, `decided_by` | None at this level. Reading a record is not logged |

## What to do about it

1. **Before a pilot:** language and communication needs (the Accessible Information Standard also asks for these), CQC location number, contingency plan, and a log of who looked at a record.
2. **With charts:** alerts, instructions and actions. Check the kinds of incident against the standard.
3. **Before sharing data with the NHS:** codes for allergies, conditions, practices and councils.
