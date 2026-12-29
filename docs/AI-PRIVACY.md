# AI privacy, DPA, and self-hosted deployment guidance

This document summarizes the AI feature privacy controls and the deployment
requirements for a production/self-hosted deployment. It is guidance, not a
legal certification.

## PHI controls

- Patient medical and identifying data is withheld from AI prompts unless the
  request explicitly sets `phiConsent: true` and the deployment has
  `AI_PHI_CONSENT=true`.
- Chat action results are sanitized through `sanitizeForAI` before being added
  to the prompt.
- Audit logs never store secrets or full Aadhaar/PAN numbers.

## Required environment variables

- `AI_PHI_CONSENT=true` enables per-request patient data inclusion.
- `AI_APPROVAL_SECRET=<64-hex-char random>` signs AI approval tokens.

## DPA

For a production SaaS deployment, the operator must provide a Data Processing
Agreement covering:

- What data is collected (including patient PHI, staff identities, and
  financial/invoice data).
- How data is protected (encryption at rest and in transit).
- How users can access, correct, export, or delete their data.
- Sub-processors (database, object storage, AI providers, payment gateways).
- Breach notification and incident response requirements.

## Self-hosted deployment

When self-hosting:

- Set `AI_PHI_CONSENT=true` only if the deployment owner accepts the reduced
  privacy guarantees.
- Do not set `AI_APPROVAL_SECRET` unless approval workflows are used.
- Run the database and object storage with encrypted connections and access
  controls.
- Restrict outbound network access to the configured AI and third-party
  providers.
