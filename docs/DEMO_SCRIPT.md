# Three-minute demo script

Setup (before judges arrive): start the backend (`uvicorn app.main:app --port 8000`) and the frontend (`npm run dev`). Run `python -m scripts.seed --reset` for a clean CK-DEMO-001. Use a window at least 1280 px wide, so the source panel docks beside the workspace. The mode badge reads **Local demo mode** unless you set `AI_MODE=live` with a key. Say which mode you are in; never present fixture output as a live model response.

| Time | Screen | What to do | What to say |
|---|---|---|---|
| 0:00 | Landing | Point at the yellow banner | "CyberKaaval is a Gemini-powered investigation assistant for Tamil and English. Everything here is fictional: no real complaint is filed." |
| 0:15 | Landing → **Explore sample case** | Click it (signs in as the assigned investigator, Meena) | "Case CK-DEMO-001: Arun says he lost ₹75,000 to a fake investment offer." |
| 0:25 | Overview | Point at the four cards, then **Show calculation** | "The complaint says ₹75,000. The statement shows a net outflow of ₹74,000. CyberKaaval keeps both figures and labels them: amber is an allegation, blue a checked record, teal a calculation. Each calculation line links to a statement row." |
| 0:50 | Ask CyberKaaval | Click the suggestion *Why is ₹75,000 reported but ₹74,000…*, or type it in Tamil: `₹75,000 புகார் ஆனால் ₹74,000 நிகர வெளியேற்றம் ஏன்?` | "Questions in Tamil get answers in Tamil. Every sentence is labelled and cited. Amounts come from code, never from the model." |
| 1:15 | Click the chip **E03 · rows 4-5** | The source panel opens with rows 4–5 highlighted | "One click shows the exact rows behind the claim. The ₹75,000 is the two payments made after the ₹6,000 came back, and that ₹6,000 return explains the difference." |
| 1:35 | Ask: *Who controls the receiving account?* | Answer status: **Insufficient evidence** | "When the records can't answer, it says so instead of guessing. No guilt scores, no invented owners." |
| 1:50 | Transactions | Point at the duplicate groups | "Receipts E04 and E05 repeat statement rows 4 and 5, so each is counted once. Payment requests are listed separately and never counted as payments." |
| 2:05 | Link graph | Point at the dashed line | "Solid lines are verified record matches. The dashed line is a hypothesis for a human to check." |
| 2:20 | Reports (sign in as Meena, then Ravi) | Create the draft → Send for review → as Ravi: Start review → Pending approval → Approve v1 → Render PDF | "A person approves one exact version. The author can't approve their own report. The PDF is bilingual, with DRAFT · SYNTHETIC DATA on every page." |
| 2:45 | Citizen view (optional) | Sign in as Arun → New complaint → type in Tanglish: *Enaku WhatsApp la investment offer vandhuchu. Naan 75000 anupinen.* | "Citizens can describe the incident in their own words. The assistant only *suggests* fields; they choose Apply, Edit or Dismiss." |
| 3:00 | — | — | "Gemini proposes; the investigator decides." |

## If something goes wrong

- A live-mode error (timeout, rate limit, missing key) appears as a labelled message with **Retry**. Say so and press Retry. The app never switches to local mode on its own.
- If the sample case was changed during rehearsal, run `python -m scripts.seed --reset`. It deletes only demo data.
- The source panel is hidden below 1280 px and opens as a full-screen overlay when a chip is clicked. Widen the window to keep it docked.
