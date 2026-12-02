# Vmaps: maps, places, routes and local leads (free, no key, no Cloud PC)

Vmaps runs on the server with OpenStreetMap data. A map, a nearby search, a route or a lead list is a normal tool call that answers in
seconds. **None of it needs the Cloud PC, a browser or Venus Code.**

## For the agent: one call

```
vmaps.find {"query":"dentists in Hisar"}            -> lead list (phone, WhatsApp, email, website, score)
vmaps.find {"query":"cafes near India Gate 2 km"}   -> nearby places, nearest first
vmaps.find {"query":"Hisar se Delhi tak"}           -> route (distance, time, steps, animated line)
vmaps.find {"query":"Hodal bus stand"}              -> the place on a map
```

Hindi / Hinglish works ("hisar me dentist ke leads nikalo"). Use `leads:true` to force a lead list, `deep:true` to also search the web for
missing phone numbers, `min_score:45` to keep only better leads.

Direct tools (same engine): `vmaps.leads`, `vmaps.nearby`, `vmaps.route`, `vmaps.geocode`, `vmaps.reverse`, `vmaps.whatsapp`, `vmaps.show_map`.
They are also exposed through the MCP endpoint as `vmaps__find`, `vmaps__leads` and so on.

## Why it never opens the computer

1. `lib/intent.ts` `mapsIntent()`: a local map / lead request is plain chat. It is checked before the "leads = computer" rules and before the
   model-based router. Leads from a named website or social network (LinkedIn, Justdial, scraping), code and multi-step jobs keep their own route.
2. `lib/tools/prompt.ts` rule 18 tells the model to call `vmaps.find` and never the computer / scout / browser for these jobs.
3. `lib/agent/native-call.ts` keeps the Vmaps tools in the tool list when the message is about maps, places, leads or routes.
4. `lib/agent/cards.ts` attaches the map card to the answer even if the model forgets to copy the block. Only results of `vmaps.*` tools are
   used: a block inside a web page can never become a card.

## Lead engine (`lib/vmaps/leads.ts`, `lib/vmaps/core.ts`)

- **Several kinds at once**: `category:"dentist, clinic"` (up to 4). One OpenStreetMap object found twice is listed once.
- **Truly nearest first**: Overpass cuts its answer in id order, not by distance. When an answer is cut, smaller circles are searched until one
  comes back whole, so the nearest places are never lost in a big city.
- **Score 0-100, grade A-D**: mobile 30, landline 18, email 25 (+3 own domain), website 15, about 8, address 5, hours 4, social 3 each (max 6),
  named 4, unnamed -20. A = reach today.
- **Phones**: Indian mobile / landline / toll-free detection, E.164 form, `wa.me` link for mobiles only.
- **Enrichment**: each lead's own website is read for email, phone (also from the page text) and Facebook / Instagram / LinkedIn / X / YouTube links.
- **Auto widening**: if the map has fewer than 3 leads with contact details, every named business is searched and the web is searched for
  the missing phones (`deep`). A number is accepted only from a search result that names the business, and is marked "from web".
- **Towns**: with no distance given, a city uses 8 km and a town 5 km.

## Chat and screen

- ` ```vmap ` and ` ```vleads ` blocks are drawn by `VMapCard` / `VLeadsCard` with `VMapView` (Leaflet): scan light, dropping pins, radar at the
  search centre, a fading search circle, a route that draws itself with a light travelling along it, fly-to when you tap a lead.
  While a block is still arriving, `VMapSkeleton` shows a radar. Reduced-motion settings switch every animation off.
- `/vmaps` has an **Ask** tab (one sentence), multi-kind lead chips, minimum score, contact filter and the web-search option.

## Data and rules

Data is OpenStreetMap plus each business's own public website: it can be old or incomplete. Check before contacting anyone and follow spam
and data-protection rules (DPDP Act, TRAI/DND, WhatsApp policy). WhatsApp links only open a chat; nothing is sent by Vmaps.

## Tests

`node --test scripts/tests/vmaps*.test.mjs scripts/tests/maps-intent.test.mjs`
