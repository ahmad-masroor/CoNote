# CoNote Repository Structure

## 1. Directory Tree Layout

```text
conote/
├── apps/
│   ├── api/                           # Backend REST API and Socket.IO service
│   │   ├── src/
│   │   │   ├── config/                # Environment variables and configuration loader
│   │   │   ├── db/                    # MongoDB connection and schema bindings
│   │   │   ├── lib/                   # Utility helpers (logger, crypto, etc.)
│   │   │   ├── middleware/            # Express middlewares (auth, validation, errors)
│   │   │   ├── modules/               # Vertical feature modules
│   │   │   │   ├── auth/              # Authentication and JWT management
│   │   │   │   ├── users/             # User profiles and user settings
│   │   │   │   ├── workspaces/        # Workspace CRUD and tenant management
│   │   │   │   ├── pages/             # Hierarchical page tree and document metadata
│   │   │   │   ├── blocks/            # Canonical block persistence and ordering
│   │   │   │   ├── realtime/          # Socket.IO event handlers and room coordination
│   │   │   │   ├── permissions/       # RBAC and access evaluation engine
│   │   │   │   ├── comments/          # Block discussion threads and replies
│   │   │   │   ├── sharing/           # Public/private share link tokens
│   │   │   │   ├── versions/          # Page snapshots and restoration
│   │   │   │   ├── search/            # Full-text document search
│   │   │   │   ├── imports/           # ChatGPT, Claude, Gemini & Markdown import
│   │   │   │   └── notifications/     # In-app alerts and notifications
│   │   │   ├── app.ts                 # Express application factory
│   │   │   ├── app.test.ts            # Integration test suite
│   │   │   └── server.ts              # HTTP & Socket.IO runtime entry point
│   │   ├── package.json               # Backend dependencies and scripts
│   │   └── tsconfig.json              # TypeScript compilation configuration
│   │
│   └── web/                           # Frontend web client (Vanilla JS/HTML/CSS)
│       ├── assets/                    # Static assets
│       │   ├── icons/                 # SVG and UI icon files
│       │   └── images/                # Static graphics and logos
│       ├── pages/                     # Standalone HTML views (login, error pages)
│       ├── src/
│       │   ├── api/                   # REST API client wrapper
│       │   ├── components/            # Reusable DOM rendering functions
│       │   ├── config/                # Runtime frontend settings
│       │   ├── features/              # Feature-scoped views and handlers
│       │   │   ├── auth/              # Authentication UI modals and widgets
│       │   │   ├── workspaces/        # Workspace switcher and settings dialogs
│       │   │   ├── pages/             # Sidebar page tree view
│       │   │   ├── editor/            # Block renderer and keyboard event handlers
│       │   │   ├── collaboration/     # Live cursors and presence avatars
│       │   │   ├── comments/          # Inline comment sidebars
│       │   │   ├── sharing/           # Share links and permission modal
│       │   │   ├── history/           # Revision history drawer
│       │   │   ├── search/            # Quick-search / command palette modal
│       │   │   ├── imports/           # File upload and importer dialog
│       │   │   └── notifications/     # Bell icon and notification popover
│       │   ├── realtime/              # Socket.IO client connection manager
│       │   ├── state/                 # Observable state store (Pub/Sub)
│       │   ├── styles/                # CSS custom properties and styles
│       │   │   ├── tokens.css         # Design tokens (colors, spacing, typography)
│       │   │   ├── base.css           # Resets and WCAG focus outlines
│       │   │   ├── layout.css         # App shell, grid, sidebar, and viewport
│       │   │   └── components.css     # Buttons, badges, and modals
│       │   ├── utils/                 # Utility DOM and string escaping helpers
│       │   └── app.js                 # Frontend application bootstrap script
│       ├── index.html                 # Main application single-page shell
│       └── package.json               # Workspace metadata and scripts
│
├── packages/
│   └── contracts/                     # Shared type definitions and schemas
│       ├── src/
│       │   ├── api.ts                 # API response, error, and pagination types
│       │   ├── blocks.ts              # Canonical block schema and operations
│       │   ├── realtime.ts            # Socket.IO event payloads and presence types
│       │   └── index.ts               # Package export barrel
│       ├── package.json               # Contracts package definition
│       └── tsconfig.json              # Compilation settings
│
├── docs/                              # Project documentation
│   ├── contracts/                     # Technical specifications and contracts
│   │   ├── API_CONTRACT.md            # REST API design specifications
│   │   ├── BLOCK_MODEL.md             # Canonical block structure and conflict rules
│   │   ├── REALTIME_PROTOCOL.md       # Socket.IO protocol specification
│   │   └── openapi.yaml               # OpenAPI 3.0 specification starter
│   ├── planning/                      # Roadmaps, ADRs, and sprints
│   │   ├── DECISIONS.md               # Architecture Decision Records (ADRs)
│   │   ├── FRONTEND_UPGRADE_BACKLOG.md# Vanilla frontend upgrade backlog
│   │   ├── ROADMAP.md                 # Product milestone roadmap
│   │   └── SPRINT_0.md                # Sprint 0 foundation charter
│   ├── security/                      # Security guidelines and policies
│   │   └── SECURITY.md                # Security, authentication, and sanitization
│   ├── ARCHITECTURE.md                # System architecture documentation
│   ├── DATA_MODEL.md                  # MongoDB data model and ERD
│   ├── PRODUCT_SPEC.md                # Comprehensive product specification
│   └── REPOSITORY_STRUCTURE.md       # This directory structure guide
│
├── scripts/                           # Tooling and development scripts
│   └── serve-web.js                   # Zero-dependency local web server
│
├── .github/
│   └── workflows/
│       └── ci.yml                     # Continuous integration workflow
│
├── .env.example                       # Documented environment variables template
├── .gitignore                         # Git ignored files and directories
├── CONTRIBUTING.md                    # Git workflow, PR rules, and coding standards
├── package.json                       # Root workspace definition
├── README.md                          # Project overview and quick start guide
└── tsconfig.base.json                 # Shared base TypeScript configuration
```

---

## 2. Architectural Guidelines & Boundaries

1. **No Monolithic Source Files**:
   - Backend routes, controllers, and services are separated per feature module inside `apps/api/src/modules/`.
   - Frontend views, state, API callers, and Socket managers are isolated.
2. **Strict TypeScript in Backend**:
   - Compiles under strict mode (`strict: true`, `noImplicitReturns: true`).
   - Shared contracts ensure API and Socket payloads are validated at runtime via Zod.
3. **Vanilla Frontend Modularity**:
   - No React/Vue/Angular framework and no CSS preprocessors.
   - Modules are native ES modules loaded natively by modern browsers (`<script type="module">`).
