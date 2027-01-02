# Decisions

Small choices made while building. The larger ones are in `PLAN.md`.

| Date | Decision | Why |
|---|---|---|
| 2026-12-23 | One Worker serves the admin app and the API | One origin, one sign-in |
| 2026-12-23 | Conflicting values are never merged or averaged. A person picks one. | Keeps every value traceable |
| 2026-12-23 | Rollback publishes a new version copied from an old one, and re-checks source rights | History stays intact, and withdrawn sources can't return |
| 2026-12-23 | Reviewers' identities are kept in the hub but left out of `/v1` | API users don't need staff emails |
| 2026-12-23 | Every connection belongs to a registry source | Terms decide what it may do |
| 2026-12-23 | API keys for connections are Worker secrets named `INTEGRATION_*`. The hub stores only the name. | No secrets in the database or browser |
| 2026-12-23 | A connection must pass a test before it can be switched on, and any edit switches it off | Nothing runs unchecked |
| 2026-12-23 | The hub fetches pages, and the agent only reads what it is given | The agent can't be talked into visiting other sites |
| 2026-12-23 | Every value from the agent needs a quote that the hub finds on the page | Stops invented data |
| 2026-12-23 | Agent keys can't use `/pipeline` | It would skip the quote check |
| 2026-12-23 | The Ollama reader has code copy scorecard numbers; the model only labels columns | Small models slip when copying tables |
| 2026-12-23 | Feed entries on other sites are skipped | A source's terms cover its own site only |
| 2026-12-23 | Women's par and stroke index are left out when a card also has a main set | The model can't yet hold both. A person can add them. |
| 2026-12-23 | Four databases that never mix: ours, the paid provider's, OpenStreetMap's and Wedge's notes. Joined by Wedge ID only. | Each has its own terms, and any one can be dropped |
| 2026-12-23 | golfapi.io data is stored, replacing "compare only" | Its terms allow it, and Dan asked for it. Phased out as our own data grows |
| 2026-12-23 | An API or file with a field mapping is imported by code, not by the AI agent | Cheaper, exact, and works when a source doesn't allow AI |
| 2026-12-23 | A later run fills gaps and updates its own source's values. It never overwrites another source's | A person settles disagreements |
| 2026-12-23 | Messages to other platforms say what changed and where to read it, not the values | The reader's own key and the source's terms still apply |
| 2026-12-23 | Signing keys are worked out from one Worker secret, never stored | Nothing to leak from the database |
| 2026-12-23 | Notes need their own permission on a key. Keys that send notes can't read, and write to one shelf only | A golf-data key shouldn't open meeting notes |
| 2026-12-23 | Course requests keep the course, country and running total. Everything else is dropped on arrival | No personal details reach the database |
| 2026-12-23 | Fetched notes are searchable straight away, with no approval step. Their source must allow storing and AI use | They're private, never part of the golf data, and assistants can search them |
| 2026-12-23 | Assistants connect to `/mcp` by signing in through Cloudflare Access and choosing Allow. Behind it is an ordinary read key, renewed every 8 hours | Nobody pastes keys into Claude, and each connection is revoked on its own |
| 2026-12-23 | Any app may register to ask for sign-in, but gets nothing until a person allows it | The MCP specification expects it. The page shows where the app returns to |
| 2026-12-23 | The timer collects from one connection at a time, up to three pages, every 15 minutes. Notifications have their own timer | Cloudflare's free plan allows 50 database statements a run. Pressing Run in the hub goes through every page straight away |
| 2026-12-23 | A course request keeps a name, a country and a count. It's only marked as held when one venue in that country clearly stands out by name | People type all sorts, and a wrong match hides a course they still want |

## Known gaps

- Rejecting a source stops new imports, publishing and rollback. It does not take down values already live.
- The agent can't read PDFs, images or JavaScript-only pages.
- Compare-only connections can be tested, but comparing isn't built.
- `scripts/elevation/heights.py` has never had a successful reply. The Environment Agency server answered 429 (too many requests) to all four height requests on 23 December 2026, including the first.
- Mapped imports take venues and notes only. Courses, scorecards and equipment still come by file, the agent or a key.
- The hub can fetch notes from RSS or an API that returns a list with the text in it. Tools that need several requests for each page (Foundry, Notion, Google Drive) have to send theirs to `/intake/notes`.
- A note deleted at its source stays in the hub.
- `/foundry/api/v1` answers the routes Foundry's Golf Data console calls today, so it can move over by changing three settings. Figures the hub doesn't hold are 0.
- Venues held back from an import are listed, but there is no button yet to link or add one.
- Rejecting an import deletes its waiting rows. The source record stays.
- Equipment goes through the same claims, review, publish and rollback as courses. A model is the thing published; its clubs, lofts and lengths are variants of it.
- Equipment specs keep one unit per field, named in the field (`loft_deg`, `length_in`, `offset_mm`), because makers publish them that way. 0 is a real value for loft, bounce and offset.
- A model's identity is brand, category, year (if known) and name. Importing it again finds the same model.
- Migration `0001` was edited to add equipment, because nothing had been deployed. From the first deploy, migrations only move forward.
- The agent can't submit equipment yet. It comes in by file (`apps/api/scripts/import-equipment.mjs`), which is a dry run unless told to send.
- Real equipment files stay in `data/`, which Git ignores.
- R2 is not bound until something stores files. Nothing does yet, and it would need switching on in Cloudflare first.
- Preview URLs are off, so the hub has one address and one sign-in rule.
- API tests allow 20 seconds each. They run against real local databases, and one timed out at 5 seconds on a busy machine.
- The live hub packs the admin app into the Worker (`scripts/embed-admin.mjs`) instead of uploading static files separately. It's one upload, and the admin files get strict security headers. Local `pnpm dev` still serves them as static files.
- Access guards `/admin` only. `/v1`, `/pipeline`, `/agent` and `/mcp` need a hub token. `/health` and `/v1/openapi.json` are open.
- Core migrations `0001` to `0003` are now live, so they can't be edited. Changes need a new migration.
- The admin app follows `DESIGN.md`, laid out like the Admin Portal page in Figma. Where they differ, `DESIGN.md` wins: no amber or purple, 24px stat numbers, 8px and 15px corners, 44px controls.
- Two badge pairings in `DESIGN.md` miss its own contrast rule: `#757575` on `#F6F6F6` (4.3:1) and `#6C241C` on `#D78076` (3.8:1). Those badges use `#313131` and `#1F1F1F` text instead.
- `DESIGN.md` has no warning colour, so "needs attention" uses Fairway Light with Deep Rough text.
- Dark mode is gone, because `DESIGN.md` doesn't define one.
- Clash Display has 0.12em of extra word spacing. Its own space is so narrow that short button labels ran together.
- Clash Display is downloaded from Fontshare at build time, not committed, until its licence is confirmed to allow sharing the file in a public repo. SF Pro can't be served to browsers, so non-Apple devices use the fallback stack.
- Venue lists are approved as a list, not one by one. A person sees the counts and 25 rows from across the file, then publishes or rejects all of it. Every value still carries its source, date and approver.
- A list publishes 40 venues at a time, so it fits the free Worker limits and can carry on after a dropped connection.
- A venue that clearly matches one already here gains the new ID and has its gaps filled, never overwritten. One that might match is held back. Nothing is merged by guesswork.
- The browser can add sources from an uploaded file, but always as unreviewed. An admin still has to approve each one.
- Search is the hub's own: any word order, with near misses offered when nothing matches. It replaces the need for Algolia.
- The hub works out course handicap and playing handicap, not a Handicap Index. Only golf unions may issue one.
- Plays-like yardages use common rules of thumb and haven't been checked against real shots.
- A very large page (over about 500 KB) can use more processing time than Cloudflare's free plan allows. The hub skips past it, but it won't finish until the page is made smaller or the plan is upgraded.
- The hub now has its own AI, on Cloudflare Workers AI. The plan said that wasn't needed, but it saves running a separate machine for simple reading. The model is GLM 4.7 Flash (open weights). It stops at 9,000 neurons a day, under the free 10,000.
- The AI says what a scorecard's columns mean and code copies the numbers. It works through the same checks as an outside agent, so it can propose and nothing else. Paid provider data is never shown to it.
- "Every club's own website" is one connection that covers the venues list. It reads the home page, the scorecard, and up to two linked pages likely to hold a fact we're missing, one page a run across all sites, a run every minute, most requested clubs first, and again after 90 days. It follows robots.txt. Social pages, booking systems and addresses shared by several venues are left alone.
- A PDF scorecard is turned into text by Cloudflare's converter, up to 3 MB. Pictures of scorecards aren't read yet.
- When a page doesn't name its course and the club has one course, the values go to that one. With several, they're refused, so two pages can't create the same course twice or mix two up.
- The AI may suggest which venue a request means. A person accepts them one by one or all together.
- An admin can remove a note and keep it out. The list of kept-out notes is only in the live private database.
- National lists loaded from open data: France (Data ES, Licence Ouverte 2.0), Finland (LIPAS, CC BY 4.0) and Wikidata (CC0). They fill gaps on venues we have, with number of holes, opening year, designer and driving range. Wikidata rows never create a venue, because many are events, closed courses or duplicates.
- Looked at and left out: Canada's open recreation database (a patchwork of city licences, and only addresses), GeoNames (many closed or renamed courses) and OS Open Greenspace (used since 26 December 2026, see below).
- When one of our venues goes live, a paid-provider club nearby that clearly matches moves under our Wedge ID. No provider value is copied. Doubtful ones wait.
- We can leave golfapi.io in a country once we hold at least 95% of its clubs, 95% as many scorecards of our own, and an open map with nine or more greens for 95% of the clubs it gives green positions for. The Coverage page works this out hourly and keeps one total a day. It counts what we hold. It doesn't check that the values agree.
- Until then golfapi.io stays in use, and everything we collect is matched against it.
- A new scorecard can be checked against golfapi.io's card for the same club. When every par agrees, with at least 90% of stroke indexes and lengths, a person can publish those together. Each still goes through the normal publish checks. Provider values are shown to the reviewer and never copied. A difference isn't treated as our mistake, because a club's own card is often newer.
- `POST /v1/match` turns another platform's list of clubs into Wedge IDs. A name without a location is never better than "maybe", and two clubs that both fit are left for a person.
- `/v1` never gives out provider ids or data, in exports included.
- Bulk loads into the live hub wait as lists. The database itself refuses data from a source nobody has approved, and that check is never worked around.
- `POST /intake/scorecards` takes one card at a time from an app. The key belongs to a connection, so it only works for an approved source and stops when the connection is switched off. Scores, names and round ids aren't read. A golfer is only counted, with a keyed hash that also covers the card, so it can't link one person's rounds.
- The same card from many golfers is one review with a count. Nine holes sent might be half a course, so the course's hole count is only taken from a full 18 or when the sender says.
- New lists read on 23 December 2026, licences checked on the publisher's own page: Utah (CC BY 4.0), British Columbia (Open Government Licence), Mexico's DENUE (free use, with a credit and a note that we changed it) and Victoria's sports facilities (CC BY 4.0, dated 2020, so it only adds to venues we already have).
- Left out on purpose: Hawaii (copied from its golf association, no licence), Scotland's sports facilities (openly licensed, but its points were placed using Google Maps), Northern Ireland (its site refuses automated downloads).
- When two lists first meet, a different postcode is no longer raised. Large sites often have more than one.
- Weather comes from two government services: the US National Weather Service in the US and MET Norway everywhere else. Neither is asked until someone approves its terms on Sources. A forecast is kept for one hour (US) or three (MET Norway), and one up to 12 hours old is served if the service is down.
- The best time to play is our own simple score of wind, rain and temperature. Lightning and frost rule an hour out. Carry is fitted to Titleist's published altitude rule and agrees with reported figures for temperature. Neither has been checked against real rounds.
- Rain in the ground uses the Environment Agency's gauges, England only. A gauge missing over a tenth of its readings is ignored. We show millimetres and don't guess at "wet" or "dry".
- Ask lets the AI use only the lookups an outside assistant gets. Any record holding a value from a source that doesn't allow AI is removed before the model sees it. Links come from what was looked up, not from the model, and any figure that wasn't in the data is flagged. Questions and answers aren't stored.
- The AI sorts by itself on the timer: what kind of place each venue is, whether it's part of a club next door, and a one-line summary and topics for each note. It works through venues once, 30 at a time, and stops at two thirds of the day's allowance. Kinds stay suggestions until a person accepts them, and only then does the Data API give them, apart from the venue's sourced values. A note's summary is dropped if it holds a figure the note doesn't.
- Every venue gets a completeness score out of 100 across ten parts, shown as a percentage with red, amber or green. Only free and Wedge's own data counts, so it measures how far we've got by ourselves. The W shows when the paid provider has nothing on a venue that we lack. Working it out compares yes or no answers only, so no provider value leaves its own database, and the Data API's figure leaves out both the provider and OpenStreetMap.
- Pictures are links, never copies: Wikimedia Commons photos with a licence that allows any use, and aerial photos the US, France, the Netherlands, Spain and Switzerland publish. Each is shown with its credit and licence, and only once its source is approved. Commons photos appear without a person checking each one, and a reviewer can hide any that are wrong.
- Opening times, phone, designer, year and holes are read from a club's own website, copied word for word, and only when we don't have them.
- Autopilot is one switch, on by default (Dan, 24 December 2026) and an admin's to turn off. It publishes waiting venue lists, facts that only fill a gap, what each venue is and matched requests. It never approves a source, settles a disagreement, changes a published value or takes a doubtful match. This loosens the brief's "a person approves everything" only while an admin has it on. An agent's key still can't approve or publish.
- Amber is a new colour, used only for the completeness score. It isn't in DESIGN.md yet.
- The hub is a Wedge product. Foundry is Gitwork's, and it is fed by the hub: it is never a source of golf data, never in the source registry and never credited on a value. Until Wedge's older notes and course request totals have a home of their own they are copied from Foundry, and that copy ends once they do. Nothing in the hub may stop working if Foundry is switched off.
- Review sorts itself. Rules put each change in one of three piles: passed every check, needs a decision, or can't be published because its source doesn't allow it. The last pile isn't a job for anyone, so it doesn't count as waiting. People who sign in can still open those records.
- Nobody should have to sort anything (Dan, 23 December 2026). With autopilot on, the AI settles disagreements and replaces live values where it's sure, up to 100 a day, and what it isn't sure of is left as it is without asking. This replaces the earlier rule that autopilot never chooses between two answers. Every decision is recorded with its reason and can be rolled back.
- Three things stay out of its reach: agreeing to a source's terms, publishing without the right to, and renaming or moving a live venue. A new venue within about two kilometres of a live one is also left, because it may be the same place. An AI agent's key still can't approve or publish: only the hub's own switch can.
- The AI is never told what golfapi.io's card says. A scorecard that differs from it is left alone.
- Courses and Equipment are tables you can sort by their headings and filter. Equipment also lists every single club, so the 7 irons from each maker sit side by side. Filters are remembered while the tab is open.
- We don't hold how far a club hits the ball. Makers publish loft and length, not carry, so the hub shows those and never estimates.
- Yards on the Courses list is the longest course from its longest tees, on golfapi.io's card. It's shown only to people who sign in, like the rest of that data, and isn't in `/v1`.
- The AI puts equipment models into ranges from their names. A range is kept only if its words are in the model's name, and it isn't published.
- The AI sums up three notes a run instead of one. On its first evening it used about 600 of its 9,000 daily neurons, so the timer was the limit, not the allowance.
- The AI sorting a venue is overruled when its name is plain: a "Golf Club" is a course, and a "Golf Centre" is unsure unless the name says range. A place can only belong to a course, and one course to another only if they share a name.
- The Courses page opens with how many courses there are and whose: all, Wedge Data, golfapi.io, and what only one side has. Each count also filters the list. A course of ours adds to the total only where golfapi.io has nothing at that venue, so nothing is counted twice.
- The Guide is Wedge's own wording, because the Rules of Golf are the R&A's and USGA's copyright. It gives the rule number, not the official text, and says no referee has checked it yet. It's in `/v1/guide`, and Ask and assistants use it for rules questions.
- Wedge's money and usage figures sit with its private notes. Only admins can open them, no key can reach them, and no AI reads them. The audit log says a cost was added, not how much. A month shows what's left over only when both its revenue and its costs are recorded.
- Clubs on Wedge's own list show in Equipment as "Specs to find". They aren't in `/v1`, because where the list came from isn't confirmed. The AI says what type each is and leaves blank what it isn't sure of.
- On 24 December 2026 Dan approved every source with its terms filled in, and read and accepted MET Norway's. The Wedge app's scorecards stay off until the app's own terms are confirmed.
- A booking link is found by the hub in the page's own links, not by the AI: the link's words have to say tee times or booking golf, or it goes to a known tee time company. Links to book a table, lesson, event or room are left out. Prices and times aren't read, because the booking companies' terms don't allow it without a deal.
- The AI has a run every minute. Every third one sorts venues, requests, notes and clubs before reading, because there are always more pages to read.
- Autopilot publishes up to 1,800 venues a day (`VENUES_A_DAY`). At about 30 writes each once matched and sorted, that is just over half of the free plan's daily writes, which leaves room for the AI and the paid provider's clubs. On a paid plan the setting goes up and nothing else changes.
- Tournaments (about 1,350, from Wikidata, CC0) sit in their own table. Which venue each belongs to is worked out from its place when asked, so new venues pick up their history without another load. A neighbour with a similar name gets nothing. A few winners and dates are missing or wrong, because people edit Wikidata.
- `release` applies the migrations and deploys in one go, and stops if a database refuses. On 24 December a check query used up the free plan's daily reads, a migration was refused and the code went out without it, so the hub was rolled back.
- The platform has to be free to run (Dan, 24 December 2026). No Workers Paid and no containers. Loads are paced to stay under the free plan's daily limits: 100,000 rows written and 5 million read, for the whole account.
- Venue names have a three-letter search index, counts per country are kept as venues change, and `/v1/changes` reads only what's new. Before this, one search or one check for changes read every venue, and a connected app could have used up the free day's reads. `costs.test.ts` fails if a connection or everyday page starts reading everything again. Sorting or filtering the Courses list by how complete a venue is still does.
- Connect and Integrations are one page. Each platform has its own setup page with its key filled into the examples, a check that waits for the first request, and notes to copy for a developer that never include the key.
- One key may make 60 requests a minute, so a runaway platform can't use up the free daily reads. Apps are told to keep their own copy and check for changes once a day.
- The hub counts its own database reads and writes, and its timers stop before the free plan's daily limits: all of them at 3.5 million reads or 88,000 writes, and publishing at 70,000 writes. Past a limit Cloudflare refuses everything until midnight UTC, sign-in included, which happened on 25 December 2026. Loading files from outside the hub has to be added to the count by hand.
- Every timer notes each run in one row per job per day (`job_days`), and what went wrong in `job_errors` for 30 days. The Jobs page shows both, when each runs next, and what's left of the day's free allowance.
- A list the AI has finished is left alone for an hour, because finding out it's still finished means reading all of it.
- Facts a club marks up for search engines, and plain sentences like "founded in 1895", are read by code. The AI is only asked for what's still missing. A page that says two different things is left alone.
- A new venue looks for its OpenStreetMap course by name and place, whether or not golfapi.io lists the club. Only the id crosses over.
- Sign-in by emailed code is on beside Cloudflare's own sign-in. Only people on the hub's list are let in, whichever they use.
- People stay signed in for 30 days. Taking someone off the hub's own list of people stops them at once, whatever their sign-in says.
- A full map of 9, 18, 27 or more holes counts as knowing how many holes a venue has. The number stays in the OpenStreetMap database.
- Opening hours from OpenStreetMap come only from the course itself, never the clubhouse, whose hours are often the bar's.
- Where a name like "Golf Centre" doesn't say what a place is, the words on its own website decide, if they're plain about it. A person's choice is never changed.
- 2,800 new venues a day (2,000 since 26 December, see below). Each one was measured at about 17 writes, not the 30 first allowed for.
- Scorecards are read by plain code, not a model. It works out each column from its numbers and its label together, gives men's and women's tees their own par and stroke index, and joins two halves of a card. Every value still has to be found on the page by the server's own check.
- A British or US card that doesn't say its unit is taken as yards, because nearly all are. If the page talks only in metres, the lengths are left out. Anywhere else, a card has to say.
- A club's own card can publish when it differs from golfapi.io's, as long as nothing is missing, nothing in it contradicts itself and at least 7 in 10 pars match. Clubs change their courses, so the club's own card is usually the newer one.
- Weather through the year comes from NASA POWER, ground height from the Copernicus 30 m model and kitchen ratings from the Food Standards Agency. They're kept by map square, many places to a row, because the free plan counts rows. All 30,000 places fit in about 800 rows, and a venue added later has them at once.
- By the sea, temperatures come from the nearest mostly-land square, because a square that's mostly water hardly warms up by day.
- The playing score and "best months" are our own simple sum. It isn't a standard and hasn't been checked with golfers.
- The climb on each mapped hole is worked out from the map's lines, so it stays in the OpenStreetMap database. The height model sees treetops and is about 30 m wide, so it says how a hole climbs, not how a green slopes.
- US recalls are checked once a week. Canada, the EU and Australia publish theirs too, but their sites aren't reachable from here yet.
- A claim is stored under its proposal, and tee and hole figures live only in the published version. A full scorecard costs about half the database writes it used to, so about twice as many can go in each day on the free plan.
- Bridgestone's site turns automated requests away, so its four models stay as they are and nothing more is collected from it. Lynx and Tour Edge publish their product lists openly, and those are where the newer models come from.
- What's near a course (places to stay, a station, golf shops, driving ranges) comes from Overture Maps, and airports from Wikidata. Only a name, a position and a website are kept. Golf teachers are left out, because those listings are often a person's own name.
- Flood and severe weather warnings are asked for live in England and the US and kept for an hour. "Nobody could be asked" is shown differently from "no warnings".
- A scorecard published as a picture is read by an open vision model on Workers AI. It's only used when every column of pars and lengths adds up to the Out, In or Total printed on it, because a model can misread a figure and a wrong one wouldn't add up. The picture itself isn't kept.
- Scorecard pages go to the front of the reading list.
- The setting of a course (wooded, open, by the sea) is worked out from a satellite land cover map within half a kilometre. It can't tell a links from any other open ground by the sea, so it doesn't call anything a links.
- "When to play" lists countries, and regions of the larger ones, with at least 15 courses. Each month's figures are the middle value across an area's courses, worked out beforehand and kept as one row.
- Lists of facts (holes, opening years, architects) publish before lists of new venues, because they improve courses people can already see. Rows about venues we don't have yet get a second look once the other lists are done.
- 2,000 new venues a day, down from 2,800, so the day's writes have room for about four times as many club websites to be read. Knowing more about the courses people can see beats adding names faster.
- A second timer, every 3 minutes, only reads websites. The first spends about half its turns sorting.
- Opening times are kept only when they cover a whole normal week. The reader puts one together itself when a site lists its days in a table. One day's hours, holiday notices and price lists are dropped.
- A designer has to be a person's name in a sentence about the course. Web agencies, committees and "designed to PGA standards" are dropped. The AI's answers go through the same checks as everything else.
- Phone numbers come from a site's own "tap to call" links, when there's only one, so the AI is no longer asked for them.
- A booking link has to lead somewhere a golfer can book. Front pages, logins, price lists, contact forms, crazy golf and shortened links are dropped.
- A venue whose name plainly says it's a golf club or course, in any of the languages we cover, is sorted without the AI unless there's another place right beside it. That's about two thirds of them.
- Club websites in French, German, Spanish, Italian, Portuguese, Dutch, Swedish, Danish, Norwegian and Japanese are read with words and patterns, not the AI. It costs nothing and can't make anything up. Tee names stay as the club writes them.
- A scorecard that doesn't give its unit is taken as yards in Britain, the US, Canada and Japan, and as metres in Austria, Australia, Belgium, Czechia, Denmark, Finland, France, Germany, Italy, the Netherlands, Norway, Sweden and Switzerland. Anywhere else it has no lengths we can use, and a page that mentions the other unit is left alone.
- Reading a club website costs 14% fewer database writes: one index and some repeat updates went. The hub's own reading is noted on each page, not in the audit log. What it leads to is still logged.
- A known club's only scorecard is copied without the AI. Once the AI's daily allowance is used up, sites in languages the code reads by itself carry on being read.
- Every venue has a short description for the app (`/v1/venues/{id}/about`), written by code from facts we hold and credit. No AI, nothing from the provider or OpenStreetMap, and it says less when we know less.
- Scorecards come with each tee's totals. A total with a hole missing is null, never a guess.
- Names from public lists lose their emoji, and phone numbers that can't exist (+1 followed by 0 or 1) are dropped.
- Average weather comes from two places. The 50 km averages stay for anywhere near the sea, because the 1 km set (CHELSA, CC0) reads too cool there when checked against weather stations. Inland the 1 km set is better, so 13,427 hill, valley and desert courses use it for temperature, rain and frost.
- About one real course in four was missing from our lists because the open map list files it under another heading, such as "social club" or "hotel". We now look by name under every heading, and ask more of what we find. OpenStreetMap was only used to count what was missing. None of its data chose or changed a row. In North America a place filed as a golf course can leave "golf" out of its name ("Imaginary River Club"), if the list is nearly certain and it has a website.
- Vermont's golf layer has holes and yardages, but the state doesn't allow its data to be sold on as it is, so it isn't used.
- Checking the lists against the world's best known courses found gaps the counts hadn't: Winged Foot read as "foot golf", and Royal Troon was skipped for having another course next door. Both rules are fixed, and rows checked by hand carry `checked: true`.
- Japanese and Korean clubs get an `english_name`, worked out from how the name reads. Readings are often wrong, so one is only kept when the club's own web address spells it the same way, or Wikidata lists it. About one name in five has one so far. The rest stay without rather than carry a guess. When the reader visits one of those sites and the page uses a single English name for the club, in its title or copyright line for example, it takes that.
- Wikidata can now add a club of its own, but only one with a website, because an entry without one may have closed years ago.
- Course outlines, sizes and entrances in Great Britain come from OS Open Greenspace, under the Open Government Licence. Unlike OpenStreetMap it has no share-alike, so it can sit in core and be served freely. The October 2026 edition names 2,130 of its 2,979 golf pieces, which earlier notes here said it didn't.
- France (BD TOPO), the Netherlands (TOP10NL) and Finland (LIPAS) publish outlines on terms that suit too, so they're in the same place, each under its own source. Ranges, mini golf and boxes drawn round a pin are left out. As a check on our lists: 634 of France's 691 mapped courses and all 160 of Finland's already have a venue. The maps, with the US and Canadian ones below, also showed us 170 clubs we lacked, Cypress Point among them. Their details come from Overture, or from the map itself where Overture has none. The British ones taken from the map alone were each looked up first, because the map keeps courses after they close.
- The US Census (public domain, 2,098 courses) and Canada's CanVec (1,752) only have some courses. So "which course am I on?" can say yes from them, but never no.
- Norway's N50 map (CC BY 4.0) gives outlines without names, cut up wherever trees or a road cross a course. Pieces within 150 m are taken as one, which makes 180 courses. Joining further apart barely changes that. A few real courses are missing from it, so it can't say no either.
- Norway's map also showed 21 clubs our lists had missed because Overture files them as a driving range, a sports league or even a music venue. The same check on names everywhere else found about 240 more, Singapore Island Country Club, Sand Valley and Real Club de Golf de Tenerife among them, and Japanese and Korean names that never say "golf" gave another 105, the Taiheiyo Club's courses included. All were read by eye.
- Disc golf, foot golf, swin golf, Japan's ground golf and Korea's park golf aren't golf. An import now passes over them, unless the name says golf as well (a "Golf and Footgolf" stays). 71 of the 37,000 rows on our lists were like that, and none had been published.
- Canada's outlines were mostly drawn between 1975 and 1999. They're kept apart, used only when a newer map has nothing, and shown with their year.
- The British map still shows some courses that have closed. It never adds a venue by itself: a missing course was only added when a current listing stood on its land, and each one was read by eye.
- A venue gets the land its pin is on. Off it, every one of the shorter name's own words has to be in the other name, within 1.2 km. One shared word isn't enough: Wimbledon Common isn't Royal Wimbledon.
- `/v1/here` says which course somebody is standing on, so the app can open the right card. The position isn't stored, and outside Great Britain it says it doesn't know instead of guessing.
- Map companies list some clubs twice, the second time with a pin in the wrong town. Once a day Autopilot merges two courses in one country with the same telling words in their names and the same phone number, up to 100 km apart, and keeps the fuller one. More than three places on one number is a chain and is left alone, and so is a place that only calls itself "Golf".
- A merged listing isn't deleted. Its Wedge ID redirects to the one that stays, `/v1/merged` lists them, and restoring a version from its page brings it back for good.
- Reading a club's website and scorecard costs 22% fewer database writes. A hole is one write instead of three, and a claim one instead of two: holes are found by their course, and claims through their venue's proposals. Nothing is lost, and about a quarter more clubs can be read each day for free.
- A company register entry is believed when it's at least 90% certain and the club's website carries its own name or says golf. That found about 340 real clubs, Hull and Bologna among them. It never replaces another listing of the same club, and paperwork such as a "retirement plan" is left out.
- Pitch and putts and par 3 courses are told by their name and marked `short_course`. They still count as courses, but the description says so and they can be listed on their own. No new kind in the database: that would mean rewriting every row for something the name already says.
- yardage-hub gives away 1,430 full American scorecards we can use: yards from every set of tees, ratings and slopes. It's share-alike, so they're kept beside the maps and never published as our own scorecards. They do count towards a venue's completeness, as the maps do, because they're free.
- A set of tees is left out when a hole is missing or its yards are more than 20 out from the printed total. Stroke indexes are left out when a number repeats, which happens when two nines are joined.
- An open scorecard finds its club when the club is published, by its map or by name and place. Tried on the American clubs waiting to go live, 92% did. A course is often just called East, so the club's name counts too.
- Finland's list has one entry per course, and 160 of them went live that way on 27 December 2026. The ones on one website, within 4 km, that start with the same name are now one venue, with the holes added up. A French entry called only "Golf" or "Golf public" can add to a club we have but doesn't make one.
- Tightened on 27 December 2026 after reading every fact taken so far: adventure golf, academy loops and rounds on a simulator don't count as a club's holes; a shop's start isn't the club's; golf day, help and member pages aren't booking links; and a phone number has to suit the country and not be a mobile. 10 of 217 facts came off.
- Tightened again on 27 December 2026, and what's read now has to pass the same test as the recheck before it's saved. One wrong designer had been taken off and put straight back. A page with more courses than the one it's counting no longer gives a hole count, and a booking link has to say it's for booking. 20 of 307 facts came off.
- The hub uses more of each free day, from 27 December 2026. Its timers now stop at 4.2 million reads or 92,000 writes, and publishing at 80,000 writes (they were 3.5 million, 88,000 and 70,000). Two wasteful lookups were cut, and each publishing turn does at least two parts. The limit of 2,000 new venues a day stays.
- Foundry's golf data page is matched before anything is taken out of Foundry. Its club list came across as "Wedge's club list" with its origin set to unknown, so it shows in the hub but can't be published until somebody confirms where the figures came from. Course requests came across as a name, a country and a count. The list of its most active users stayed behind, because it names golfers. Its course tab was empty.
- The Share page lists who can get in and writes the invite for an admin to send from their own email app. The hub sends no email itself. A new person has to be added to the Cloudflare policy as well.
- "What we could add" gives the steps for each free service that needs a key. Denmark's national map is left out, because signing up takes a Danish business ID.
- The split between the two platforms, set by Dan on 27 December 2026. The hub owns golf data: courses, venues, equipment, maps and scorecards. Foundry keeps money, requests and everything that comes from the app. Foundry's own golf data is retired once the hub is plugged in, and what the hub builds shows up in Foundry, so the two work side by side. Meeting notes don't belong in the hub: the 50 it held were removed.
- Lists that bring in new courses now publish before lists that only add facts to courses we have. The fact lists were using the day's writes first, then had to be read again once the new courses arrived.
- New courses load first each day, from 28 December 2026. While a list with new venues is waiting, one part is published every minute from midnight UTC, and the timers that read websites wait. Reading starts once the day's new venues are in, or publishing has used 84,000 writes. The daily cap goes from 2,000 to 4,500 new venues. Before this, reading used most of the writes: 27 December added about 590 venues.
- `/v1/changes` goes by version id, which is already in date order, so its index was dropped. That saves a write for every version published. Timers with nothing to do no longer spend a write saying so.
- Tying new venues to their maps no longer reads every map nobody has. It was about 40,000 reads a batch, which at a batch a minute would have stopped the hub at the free read limit after about 100 batches.
- One club listed twice is now caught when the names are only nearly the same: a spare word ("Town & Country"), a place name or a letter of difference, with the same phone number and within a few km. A different direction, colour or "Executive", or a course named after its resort, still counts as another course. A word-for-word match keeps its old reach of 100 km.
