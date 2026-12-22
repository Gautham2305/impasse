# Marketplace readiness

Checked 2026-12-22 against Atlassian's public documentation and production 2.1.0. Nothing here has been submitted.

## Two apps are required

- Atlassian lists apps that work with both Jira and Confluence [as paid apps only](https://developer.atlassian.com/platform/forge/distribute-your-apps/).
- An app that is licensed, or submitted for listing, [cannot be shared by installation link](https://developer.atlassian.com/platform/forge/distribute-your-apps/). Atlassian's stated answer is a separate, unlicensed copy.
- So the current app stays unlicensed for Codegeist, and a second app ID carries the Marketplace edition. **Never submit or license the current app before judging ends (3 February 2027).**

## Done

- [x] Forge app, production 2.1.0, eligible for Runs on Atlassian, no external data transfer
- [x] Jira required, Confluence optional, declared in the manifest
- [x] Five permissions, each used; `app.rovo` metadata present (required for `rovo:mcp` apps from 5 January 2027)
- [x] Display names not stored; stored data removed by Atlassian after uninstall
- [x] Privacy policy and terms written; user guide in [JUDGE_GUIDE.md](JUDGE_GUIDE.md)

## Needed by both editions

- [ ] Personal data reporting and closed-account handling, because the form's answer is "Yes": built and checked on development 5.x, **not in production 2.1.0 yet**
- [ ] Contact email in the privacy policy and terms, and both published at public URLs
- [ ] Fresh production install test

## Needed to submit the Marketplace edition

- [ ] Second app registered, `licensing.enabled: true`, and reduced function when unlicensed
- [ ] Marketplace partner profile and acceptance of the partner agreement
- [ ] Price, listing text, images, public documentation, support contact
- [ ] End user terms for a paid product, and a data processing addendum if we process personal data for customers
- [ ] Privacy and Security tab and permission reasons
- [ ] Security questionnaires

## Needed for approval and sale, after submission

- [ ] Partner identity verification: Atlassian quotes 2-3 business days. Its guide says the ticket arrives on submission; one developer was told it must be finished before uploading.
- [ ] Vulnerability scan and review: 5-10 or 10-15 business days, depending on the page
- [ ] Payment and tax details

## Not settled

- Whether the Codegeist Marketplace bonus accepts a listing under a second app ID. The rules ask for a listing or review-ticket link and do not mention app IDs. Ask the organizers before the deadline.
