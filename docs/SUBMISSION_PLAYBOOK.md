# DataFlow — Hackathon Submission & Execution Playbook
## Toggle Wars: The Flagsmith Experimentation Hackathon (Track 01: Test Something Real)

This playbook outlines the exact end-to-end execution workflow to take the project from current state through the Sunday deadline (Nov 29, 2026, 8:00 PM IST).

---

## 1. Immediate Action Checklist (Saturday)

### 1.1 Verify Flagsmith Cloud Allocation Split
1. Log into **Flagsmith Cloud**: [Experiment #1457 Console](https://app.flagsmith.com/project/56827/environment/i9DYkVgUwWmiDsvJEA2nFx/experiments/1457).
2. Confirm the rollout split between **Control** (`"Get Started"`) and **Variant B** (`"Start Free Trial"`) is set to **50% / 50%**.
3. Confirm status is **Active** and Metric is `#1515` (`button_click`).

### 1.2 Distribute Promotion Links for Organic Traffic
Share the links below across developer communities.
> **Methodological Rule:** Ask people to *"check out our landing page and test performance"*, NOT *"click the button"*. Directing users to click introduces compliance bias.

- **Discord (Toggle Wars / WeMakeDevs):**
  ```text
  Hey everyone! For Track 01, we deployed DataFlow on Render with Flagsmith feature flag experimentation. Could you check out how quickly the page loads and looks on your device?
  https://dataflow-flagsmith-a-b-experimentation-1.onrender.com?src=discord
  Happy to test and review your projects in return!
  ```
- **WhatsApp Groups:**
  ```text
  Hey guys, check out our hackathon project deployment for Toggle Wars! Let me know if the UI loads smoothly for you:
  https://dataflow-flagsmith-a-b-experimentation-1.onrender.com?src=whatsapp
  ```
- **LinkedIn / X:**
  ```text
  Building production-grade feature experimentation with @Flagsmith and Node.js for Toggle Wars! Testing multivariate hero copy with ClickHouse telemetry and Bayesian statistical governance:
  https://dataflow-flagsmith-a-b-experimentation-1.onrender.com?src=linkedin
  ```

*Note: The server automatically filters preview bots (WhatsApp, Discord, LinkedInBot, Twitterbot) and attributes sources without inflating exposure counts.*

---

## 2. 2-to-3 Minute Video Walkthrough Script

Use Loom, OBS, or QuickTime to record a 2–3 minute video. Follow this exact flow:

### Slide / Scene Breakdown:
| Timecode | Visual on Screen | Spoken Script / Voiceover |
|---|---|---|
| **0:00 – 0:35** | **Live Render App** (`https://dataflow-flagsmith-a-b-experimentation-1.onrender.com`) in Chrome DevTools. | *"Hi judges, welcome to DataFlow. For Track 01, we built an end-to-end production A/B testing pipeline using Flagsmith, Node.js, and Bayesian statistical governance. Here is our live production app running on Render. Notice how each visitor receives a cryptographically secure UUID cookie. When a visitor loads the page, Flagsmith deterministically buckets them into either Control 'Get Started' or Variant B 'Start Free Trial'. If I refresh, my assignment is identical. When I click the CTA button, a conversion event is sent to Flagsmith's event API, and our server sets a persistent cookie to prevent duplicate conversion fraud."* |
| **0:35 – 1:15** | **Flagsmith Cloud Dashboard** (`Experiment #1457`). | *"Here is our Flagsmith Cloud dashboard for Experiment #1457. We track the 'button_click' metric across both arms. Before launching publicly, we conducted a full A/A pipeline benchmark with 201 synthetic exposures across identical 60% conversion rates to prove warehouse reconciliation. Flagsmith's ClickHouse warehouse matched our local logs down to the single event. We also tested runtime dynamic reallocation without redeployment, transitioning from 85/15 to 50/50."* |
| **1:15 – 2:00** | **Terminal: Governed Rollout Engine** (`npm run rollout:dry-run`). | *"In production, feature rollouts must never be based on gut feeling. We built an automated governance engine in `auto-rollout.js`. When we run `npm run rollout:dry-run`, our engine evaluates three strict gates: First, sample size. It requires reaching our pre-registered sample size of 2,064 total exposures for Horizon B. Because our weekend interim sample is underpowered, the engine halts rollout. Second, it tests Bayesian statistical significance, requiring a 95% win probability with a credible interval strictly above zero. Third, it requires human engineer sign-off."* |
| **2:00 – 2:45** | **Terminal & Docs: Rigor Test Suite & Pre-Registration** (`npm test`). | *"Finally, our methodology is committed in `PREREGISTRATION.md` with git-timestamped provenance. To prevent Simpson's paradox, our analysis strictly isolates balanced Phase 5 traffic by subtracting the pre-launch baseline. Running `npm test` executes our full rigor suite offline with zero secrets required: testing assignment determinism, SRM chi-square and exact binomial math, fail-safe fallbacks, and our Monte Carlo Bayesian engine. Thank you!"* |

Upload to YouTube (Unlisted) or Loom, then paste the link into `README.md` under `## Demo Video`.

---

## 3. Sunday Afternoon Checkpoint Execution (One-Command)

At **4:00 PM – 6:00 PM IST on Sunday, Nov 29**:

### Step 3.1: Capture Dashboard Screenshot
1. Open Flagsmith Cloud Dashboard:
   `https://app.flagsmith.com/project/56827/environment/i9DYkVgUwWmiDsvJEA2nFx/experiments/1457`
2. Take a clear full screenshot of the experiment results table.
3. Save the image file as:
   `docs/screenshots/dashboard-real-traffic.png`

### Step 3.2: Note Cumulative Numbers & Run Checkpoint
Note the 4 cumulative numbers from the Flagsmith dashboard:
- Control exposures ($N_c$) and clicks ($K_c$)
- Variant B exposures ($N_b$) and clicks ($K_b$)

Run the automated checkpoint command:
```bash
npm run checkpoint -- --cum-control-n=<N_c> --cum-control-k=<K_c> --cum-variant-n=<N_b> --cum-variant-k=<K_b>
```
*(Example: `npm run checkpoint -- --cum-control-n=185 --cum-control-k=86 --cum-variant-n=155 --cum-variant-k=71`)*

**What this automatically does:**
1. Subtracts the 120/76 and 94/56 baseline to calculate net organic Phase 5 traffic.
2. Computes SRM chi-square and p-value.
3. Computes 100,000-draw Bayesian posterior rates and 95% Credible Interval.
4. Generates `docs/snapshots/snapshot-4-sunday-final.json`.
5. Updates `docs/REAL_TRAFFIC_REPORT.md`.
6. Updates `README.md` results table and "Judge in 60 Seconds" summary.
7. Enables Figure 2 with the screenshot.

### Step 3.3: Commit and Push
```bash
git add .
git commit -m "docs: finalize Sunday interim real-traffic evaluation and walkthrough video"
git push origin main
```

---

## 4. WeMakeDevs Hackathon Submission Form Fields

When submitting on the hackathon platform, copy and paste these pre-formatted fields:

### Project Name:
`DataFlow — Flagsmith Experimentation & Bayesian Governance Pipeline`

### Tagline / One-Liner:
`Production-grade multivariate feature experimentation on Node.js with Flagsmith Cloud, ClickHouse telemetry, Sample Ratio Mismatch diagnostics, and Bayesian rollout governance.`

### Track:
`Track 01: Test Something Real ($2,000 cash)`

### GitHub Repository:
`https://github.com/Abhishek-ias/DataFlow-Flagsmith-A-B-Experimentation`

### Live Production URL:
`https://dataflow-flagsmith-a-b-experimentation-1.onrender.com`

### Video Walkthrough URL:
*(Paste your YouTube / Loom video link here)*

### Detailed Project Description:
```markdown
### Overview & Problem Statement
In modern product engineering, feature flags and A/B tests often suffer from sample ratio mismatches (SRM), lack of statistical rigor, duplicate event fraud, and premature rollout decisions based on noisy interim data.

For Track 01 ("Test Something Real"), DataFlow implements an end-to-end, production-grade experimentation pipeline testing Call-to-Action (CTA) copy on a live SaaS landing page hosted on Render, powered by Flagsmith Cloud and ClickHouse telemetry.

### Key Technical Architecture & Implementation
1. **Multivariate Feature Flagging:** Deterministic user bucketing between Control ("Get Started") and Variant B ("Start Free Trial") using Flagsmith's server-side Node.js SDK with HTTP-only UUID cookie persistence.
2. **Telemetry Ingestion & Hardening:** Protected conversion endpoint (`/api/convert`) rejecting client-supplied IDs, enforcing strict UUID validation, filtering search and social link-preview crawlers (WhatsApp, Discord, Slackbot), and deduplicating repeat conversions per session.
3. **Pre-Registration Provenance:** Hypotheses, sample size calculations, minimum detectable effects (MDE), and decision rules pre-registered in `PREREGISTRATION.md` prior to examining outcome data.
4. **Simpson's Paradox Prevention:** Dynamic runtime reallocation (Phase 2 at 85/15) is strictly partitioned from public balanced traffic (Phase 5 at 50/50) via baseline subtraction matrices, avoiding invalid aggregation across different allocation windows.
5. **Sample Ratio Mismatch (SRM) Diagnostics:** Independent chi-square goodness-of-fit and exact binomial diagnostics (`npm run srm`) detect traffic delivery anomalies.
6. **Governed Rollout Engine:** Automated decision pipeline (`auto-rollout.js`) enforcing sample size gates (N >= 2,064 total), Bayesian credible interval positivity (CI_low > 0), and engineer interactive approval before flag mutation.
7. **Offline Rigor Suite:** 100% zero-secrets test suite (`npm test`) validating determinism, SRM math, and Bayesian Beta-Binomial samplers in isolated sandbox environments.
```
