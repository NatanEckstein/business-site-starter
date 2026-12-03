# Copy for this business

## Write the first draft

Use the business brief and each page's purpose, not a reusable marketing pitch.

- **Say the thing.** "מתקינים מזגנים מיני-מרכזיים בדירות בירושלים, כולל תיאום עם
  ועד הבית" is useful; "פתרונות מיזוג מתקדמים המותאמים לצרכיכם" is interchangeable.
- **Use verified facts.** Never invent prices, guarantees, timelines, numbers,
  clients, testimonials or awards. If a fact is unknown, ask or omit the claim;
  do not publish an assumption as evidence.
- **Answer buying questions.** Explain scope, exclusions, process, area served
  and realistic expectations where the business has supplied the answers.
- **Match the speaker.** Use words this owner and these customers would use.
  A locksmith and an accountancy firm need different voices. Plain, specific
  sentences are often stronger than polished sales language.
- **Use short paragraphs.** Make dense information easy to scan on a phone;
  let the subject determine list length and sentence rhythm.
- **Give each page its own job.** A service page explains that service; a
  project page describes the actual work. Do not recycle the homepage pitch.
- **Write microcopy too.** CTA labels name the next action; form hints, errors,
  empty states and confirmation messages explain what happens or what to do.
- **Keep headings informative.** Replace "הפתרון שלנו", "החזון שלנו" and
  "למה לבחור בנו" with content-specific headings unless their use serves a
  real purpose on this page.

## Language constraints

**Do not use an em dash (`—`, U+2014) in any agent-authored website text, in
any language.** Use a comma, full stop, colon, ordinary hyphen, parentheses
or a rewritten sentence as appropriate. This applies to headings, body copy,
CTA labels, navigation, footer, forms, state messages, alt text, SEO/share
metadata, settings and content-type labels/help/placeholder text you create.
It does not ban syntax in code or punctuation in these instruction files.

Remove writing habits that sound generated when they do not fit this business:
inflated claims, artificial transitions, rhetorical repetition, repeated
"לא רק X אלא גם Y", unnaturally symmetrical lists and high-register words the
owner would never say. Do not decorate every sentence or force every idea
into three benefits. Keep useful repetition such as a consistent action label.

## Copy refinement pass

**The first content draft is not the final copy.** After all site text is
written and rendered, make a separate editorial pass.

1. Go page by page, address by address. Read every page from heading to footer
   in its rendered context; include detail and legal pages. Also inspect all
   agent-authored text outside the visible body: metadata, alt text, settings,
   field help and form/error/empty/success states. Review shared text once and
   check its fit wherever it appears.
2. Read the copy aloud. Simplify long or artificial sentences; replace vague
   claims and marketing clichés with concrete wording. Check that the tone
   sounds like this business and each heading says something useful.
3. Compare pages for copied paragraphs, repeated slogans and identical pitches.
   Keep each page aligned with its purpose. Verify every factual claim against
   the brief or supplied evidence; remove unsupported claims.
4. Search agent-authored text sources for U+2014. For file-based site copy,
   `rg -n '—' src/site 'src/app/(site)'` (which includes the content in `src/site/content`) is a starting point;
   include any other changed text-bearing files. Inspect actual settings and
   content via the admin, available read tools or a data export as well: a repo
   search cannot verify database-only copy. Check decoded/rendered text too,
   since an entity or escape can render the same character.
5. Fix findings in the source the owner edits, then verify the saved/rendered
   result and repeat the search over affected sources. Do not mark the pass
   complete while agent-authored site text remains unreviewed.

Reapply these checks to text introduced by later design or QA changes.
