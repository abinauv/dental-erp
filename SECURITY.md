# Security Policy

## Supported Versions

| Version            | Supported          |
| ------------------ | ------------------ |
| Latest 3.x release | :white_check_mark: |
| Anything older     | :x:                |

Security fixes come out as a new 3.x release. Older releases aren't fixed
separately, so updating to the
[latest one](https://github.com/abinauv/dental-erp/releases/latest) is how you get
them.

From 3.3.0 on, DentalERP tells admins on the dashboard when the version they run
has a known security problem. Published problems are listed under
[security advisories](https://github.com/abinauv/dental-erp/security/advisories).

## Reporting a Vulnerability

If you discover a security vulnerability in DentalERP, please report it responsibly.

**Do NOT open a public GitHub issue for security vulnerabilities.**

### How to Report

1. Email **[abinavselvam@gmail.com](mailto:abinavselvam@gmail.com)** with:
   - A description of the vulnerability
   - Steps to reproduce
   - Potential impact
   - Suggested fix (if any)

2. You will receive an acknowledgment within **48 hours**.

3. We will work with you to understand and resolve the issue before any public disclosure.

### What to Expect

- **Acknowledgment**: Within 48 hours of your report.
- **Status Update**: Within 5 business days with an assessment.
- **Resolution**: We aim to release a fix within 14 days for critical vulnerabilities.
- **Credit**: We will credit you in the release notes (unless you prefer to remain anonymous).

## Security Best Practices for Deployment

- **Never commit `.env` files** — use `.env.example` as a template
- **Generate strong secrets** for `NEXTAUTH_SECRET`, `ENCRYPTION_KEY`, and `CRON_SECRET`
- **Use HTTPS** in production (reverse proxy with nginx or Caddy)
- **Restrict database access** — don't expose MySQL to the public internet
- **Keep dependencies updated** — run `npm audit` regularly
- **Change default credentials** immediately after seeding the database
- **Leave `CLINIC_SIGNUP` unset** unless new clinics should sign up on your server by
  themselves: with `open`, anyone who can reach it can create a login
- **Give each person their own login and the smallest role that fits**, and deactivate
  it on their last day; it stops working at once
