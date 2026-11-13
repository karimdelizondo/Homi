# START HERE — Homi PRD + Replit kickoff

**This is a documentation package, not a built app.** It contains no API secrets and makes no real purchases.

## Files in this ZIP

```text
Homi_Replit_Ready/
├── README.md                  # Public project description (not live code)
├── README_FIRST.md            # This import guide
├── replit.md                  # Root-level instructions for Replit Agent
└── docs/
    ├── PRD.md                 # Final product specification, v1.0
    ├── DECISIONS.md           # All provider decisions and validation gates
    └── BUILD_PLAN.md          # Milestones, acceptance criteria, course tasks
```

## Manual import into Replit
1. Create/open a Replit project named `homi`.
2. If Replit's upload supports archives, upload/extract the ZIP. Otherwise unzip locally and upload the **files/folders** individually. Preserve the paths above, especially **`replit.md` at repository root** and **`docs/PRD.md`**.
3. Open Replit Agent **Plan Mode** (if available; otherwise tell it explicitly **DO NOT CODE YET**).
4. Paste the kickoff prompt from `KICKOFF_PROMPT.txt` in the parent package, or use the sample below.
5. Review the architecture, schema/RLS plan, phased budget and first milestone. Only then approve implementation.
6. When instructed for the first real integration, enter keys in **Replit Secrets**, not code or chat. Never add production Crossmint card details or place a real order for the class project.

### Kickoff prompt (copy into Replit Agent)

> We're building **Homi** for ENTI 333. Read `docs/PRD.md`, `docs/DECISIONS.md`, `docs/BUILD_PLAN.md`, and root `replit.md` completely before taking action. Work in Plan Mode. **Do not generate, edit, install, or execute app code yet.** Summarize Homi's goals, distinguish P0 vs P1 features, present a viable React/TypeScript + Supabase architecture with tenant-isolated RLS, list needed secrets by NAME only, and propose small milestone-based implementation with acceptance tests. Gemini, Supabase Auth/PostgreSQL/Realtime/Cron, Stripe Sandbox, SerpApi and Crossmint have been selected, but Crossmint's Canadian and safe testing support is unverified. **Real charges and live orders are prohibited; use mocks for retailer checkout.** Explain budget and API risk, identify any open decisions, and ask for team approval before starting M1.

## Important project realities
- No direct Replit upload is performed by this file package; importing is a user action unless Replit is connected to this chat.
- A chosen API provider does not mean its keys are connected or its functionality is verified.
- Stripe Sandbox does not fund Crossmint purchases.
- Supabase Realtime does not equal push alerts when the app is closed.
- Originality is a hypothesis to validate through customer interviews and competitor evidence, not a guaranteed claim.
- ENTI 333 submission includes a GitHub link, public blog article, video walkthrough link and presentation materials by **Dec. 2, 2026 at 11:59 p.m.** according to the course outline.
