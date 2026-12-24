# Changelog

## Unreleased

### Added

- Google sign-in, emailed registration codes, and password reset. Each stays off until its environment variables are set; see `docs/deployment/DEPLOYMENT.md` section 4.
- A privacy policy page at `/privacy.html`, linked from the login page.
- Profile and workspace settings, workspace role management, theme selection, command palette actions, page icon and cover controls, keyboard shortcuts help, and sidebar favorites/recents/collapse persistence.
- A local, extractive Key takeaways action for saved page content.
- Page-level width/font preferences, nested breadcrumbs with sibling navigation, and four built-in starter page templates.
- An installable PWA shell with a bounded static asset cache and offline connection status.
- Per-message review selection for pasted chat transcripts before import.
- Page-level import provenance with source metadata and paginated, access-checked API records.
- A Phase 5–7 status note documenting implemented features, verification, saved design decisions, and remaining work.

### Security and deployment

- Page cover and user avatar URLs accept only HTTP(S) schemes.
- Vercel now serves a content security policy and related browser security headers; embedded frames are limited to the supported video hosts.
- Deployment guidance documents the same-site refresh cookie setup and the GridFS storage limit on MongoDB Atlas M0.

### Verification

- Typecheck, automated unit/API tests, and production build pass on the current local checkout. Manual browser, two-session realtime, and release accessibility checks remain outstanding.
