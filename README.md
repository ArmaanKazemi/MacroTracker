# Pithos — personal nutrition tracker (PWA)

*A pithos is the great storage jar of ancient Greece.*

A dark, athletic-looking nutrition tracker that runs entirely in your browser. You can install it to your iPhone home screen and it works offline. There's no backend, no account and no AI. All your data stays on your phone in IndexedDB.

- **Today:** a calorie ring at the top (remaining in the middle, eaten and % of goal underneath), then protein, carb and fat bars (with *of which sugars* under carbs and *of which saturates* under fat), four meal sections, water & supplements and a date switcher. The switcher goes into future days too, so you can log ahead (e.g. tomorrow); tap the date to jump back to today.
- **Meals:** tap a meal's name on Today to open its page: every food in it, total calories against the recommended range, and nutrition (protein, carbs with sugars and fibre, fat with saturates, sodium, potassium, and all vitamins and minerals) against that meal's share of your daily goals. Remove foods there with ✕ or a swipe (with Undo). The chevron on a meal card collapses its list; that's remembered.
- **Quick log:** in the add-food sheet, tap **Quick log** and type everything you had, one food per line or separated by commas, e.g. `200g chicken breast, 2 eggs, 1 scoop impact whey` or `chicken wrap 450kcal 35p 40c 12f sodium 800mg`. Your saved foods are matched first, then CoFID. Amounts can be grams/ml, counts ("2 eggs", "half a banana") or your serving names ("1 scoop"). You can give your own values: kcal, protein/p, carbs/c, fat/f, sugar, sat fat, fibre, sodium (mg), salt (g, converted to sodium) and any vitamin or mineral. Values are for the amount you write: `greek yoghurt 150g 99kcal 15p` logs 150 g. Check the list, change a match or an amount, then **Log all** (Undo available). No AI, works offline, free.
- **Water & supplements:** one card on Today; swipe sideways (or tap the tabs) between the water jar and your supplements. Supplements are compact two-column pills. Add each supplement with its dose and, optionally, what one dose contains (e.g. `vitamin d 25µg, epa+dha 500mg`). Tap a pill to tick it off for the day; anything it contains counts towards your nutrient totals (and Apple Health), without adding calories or "no data" warnings. If a supplement does have calories or macros, a **Supplements** line under the meals shows what it adds, so the meals plus that line always equal *Eaten*. Tap **Edit**, then a pill, to change or delete it.
- **Medications:** a third tab on the same card. Add each medication with its dose, when in the day to take it (morning, midday, evening and/or night; one dose each), how often (every day, every few days, or on chosen weekdays), when it starts and how long for (ongoing, or a set number of days or weeks, showing the last dose and how many days are left). Each dose due that day is a pill you tick off; the tab shows how many are taken. Notes (e.g. "not with dairy") show under the day's doses. Medications never count towards nutrients. Stored as `medications` and `medLog` (taken doses per day), both included in backups.
- **Body** (from Today or Trends): log weight and, optionally, body fat % for any day, in kg or stone and pounds (kg by default; height in cm or feet and inches). Shows your trend weight (smoothed, so daily swings don't mislead), BMI with its range and body fat. One chart switches between weight (weigh-ins, trend line, goal and a dashed prediction), BMI (with the healthy 18.5–24.9 band) and body fat, over 1M/3M/6M/1Y/All. **Predictions:** when you'd reach your goal weight at your current trend, at your plan's pace, and if you keep eating like the last 2 weeks (from your logged food against your energy use). **Your plan:** sex, age, height, activity, goal weight and pace give your resting and everyday burn (Mifflin–St Jeor), the healthy weight range for your height and a suggested daily calorie, protein, carb and fat target (never below 1,200 kcal for women or 1,500 for men). "Use these as my goals" applies it from today; it never changes your goals on its own. Stored as `body` (weigh-ins) and `profile`, both in backups.
- **Water:** the glass fills as you drink. Once you beat your goal, a few drops roll over the rim and down the sides, and a pool forms at the base. The drops replay each time you drink more; the pool just stays.
- **Same as yesterday?** When you add food to a meal, yesterday's version of that meal is offered at the top. One tap copies it all (Undo available). It also appears on an empty meal's page.
- **Nutrients:** the vitamins, minerals, fibre and fats you track, each with a daily target and an optional upper limit. It always opens on **Day** (a single day). **Weekly average** (Monday to Sunday, over the days you logged) has a week switcher and a Mon–Sun strip under each bar. Each has *Low / % / Met* flags.
- **Trends** (its own tab): a summary of how you're eating over time.
  - Chart calories, protein, carbs, fat, sugars, saturates, water or any tracked nutrient (picker at the top) over **1W, 1M, 3M, 6M, 1Y or All**.
  - Daily bars, a smoothed trend line and your goal as a dashed line. From 6 months up, bars are weekly averages.
  - The header shows the average over logged days and the difference from the previous period of the same length. Press and drag on the chart to read any day.
  - **Insights & data:** 3/7/14/30-day changes (each against the period before) with sparklines.
  - **Average daily score** (7 or 30 days): how close each day came to your calorie goal, protein, the sugar and saturates limits and every tracked nutrient. Also shows days logged, day streak and how many nutrients are on target.
  - **Strongest / Needs attention:** your best and worst covered nutrients.
  - **Nutrient coverage:** every tracked nutrient's average per logged day against its target. Tap one to chart it.
  - Days with only supplements don't count as logged. Nutrients switched on recently only count from that day.
- **Navigation:** Today, Nutrients, +, Trends and Foods are in the tab bar. **Settings** is the slider button at the top right of Today and Trends.
- **Goals are remembered per day.** Changing calorie or macro goals, sugar/saturates limits, water, nutrient targets or upper limits, or which nutrients you track, applies from that day onwards. Earlier days keep the goals and tracked nutrients they had, on Today, meal pages, Nutrients (day and week strips) and Trends (each day's score, and a goal line that steps where it changed). Stored in the backup as `goalHistory`. Goals changed before this version can't be recovered, so days before the update use the goals you had when you updated.
- **Tracked nutrients** (Settings → Tracked nutrients): switch any of 32 nutrients on or off. Grouped as Vitamins (A, C, D, E, K, B1, B2, B3, B5, B6, biotin, folate, B12, choline), Minerals (sodium, potassium, calcium, magnesium, iron, zinc, iodine, selenium, phosphorus, copper, manganese, chromium, molybdenum, chloride, fluoride) and Fibre & fats (fibre, ALA, EPA + DHA).
  - Presets: **Core** (the original 17, the default), **Extended** (Core plus vitamin E, choline, B6, B1, B2, B3, phosphorus) and **Everything**. Each group also has **Select all** and **Clear**, and any switch can be changed afterwards.
  - Each nutrient's daily target and upper limit can be edited, with **Reset to default**. Defaults are US adult male values.
  - A switched-off nutrient is hidden everywhere (Nutrients, meal pages, food details, the custom-food form, the Low/Getting there/On target counts), but its data is kept: switch it back on and its history returns.
  - A nutrient switched on for the first time counts from that day: earlier days show its value but aren't marked low, and the 7-day average skips them.
  - Some upper limits only apply to part of what you eat, and say so under the limit. Vitamin A's 3,000 µg is for preformed vitamin A (retinol) only, so it's only checked against foods that give retinol separately. Niacin, folate, vitamin E and magnesium limits count supplements only.
  - Quick log and supplements understand every nutrient, tracked or not (e.g. `15mg vitamin e 550mg choline 1.3mg vitamin b6`). In Quick log, anything you don't type counts as 0.
  - Tracked: fibre, potassium, magnesium, folate, vitamins C, A, K, D and B12, iron, zinc, calcium, iodine, selenium, omega-3 ALA, EPA + DHA, and sodium.
  - Going over an upper limit turns the bar red ("Over upper limit"). The limits for magnesium (supplements only), folate (supplements / fortified foods) and vitamin A (preformed only) can't be judged from food totals, so they're shown but never flagged.
  - **Sodium works the other way round:** it's a limit (2,300 mg by default). The bar stays green while you're under it (showing how much of the limit you've used) and turns red only once you go over. Limits never count as "getting there".
- **Barcodes:** **Scan** starts the live scanner; if it struggles, tap **Take a photo of the barcode** (the phone's camera focuses better and Pithos reads the code from the photo), or type the number. Scanned products show **Save to My foods** and **Edit values**: Open Food Facts data is crowd-sourced and can be out of date, so correct it from the pack once and your copy is used every time you scan it after that.
- **Food search:**
  - UK CoFID (McCance & Widdowson) generic foods, bundled so search works offline.
  - UK branded products from Open Food Facts, plus camera barcode scanning.
  - Missing micronutrients show as **no data**, never as zero. You can link a food to a similar CoFID food to estimate them.
- **Planner & Pantry** (button at the top of Foods; *Today's plan* card on Today):
  - **Pantry:** items with name, brand, location (fridge / freezer / cupboard / supplements), quantity and unit (g, ml, items, packs, capsules), pack size, low-stock level, optional expiry, optional weight of one item, and a linked food for nutrition. +/− buttons adjust stock (by 10 for g/ml, 1 otherwise). Badges: *Low stock*, *Expires in N days* (3 days or less), *Expired*. Supplements with a daily dose show days left and *Reorder in X days* (a week before running out).
  - **Recipes:** your saved meals, now with tags (breakfast / lunch / dinner / pre-training), a *prep the night before* note, and ingredients linked to pantry items (picked automatically when the names match, or chosen per ingredient; *From pantry* adds one directly). Calories, macros and tracked micronutrients per serving come from Pithos's food data.
  - **Weekly planner:** Monday–Sunday, breakfast / lunch / dinner plus an optional pre-training snack. Tap a slot to pick a recipe (ones tagged for that slot first), set servings, *Move to…* another slot, or drag with a mouse. Each day shows calories, protein, carbs and fat against that day's goals.
  - **Prep tomorrow:** tomorrow's prep notes plus *Defrost …* for frozen ingredients, on the planner and on Today from 5pm.
  - **Shopping list:** what the rest of the planned week needs minus pantry stock (rounded up to whole packs, topping back above the low-stock level), plus anything at its low-stock level, plus your own items (e.g. whiteboard). Grouped by location; tick items off; *Add bought items to pantry* updates stock (ingredients not in the pantry are added to the cupboard; your own items are just cleared). *Export as text* gives a plain list to copy or share.
  - **Log as eaten:** on a planned slot (planner or Today) logs the recipe to the food log, then asks before taking its ingredients out of the pantry (showing exactly what).
  - Stored with your other settings, so it's in the JSON backup; the food log, gut log and goals are untouched.
- **Gut log** (row on Today under Water & supplements, and its own page): record bowel movements in a few taps.
  - Quick add: date and time (now by default), Bristol stool type 1–7 (picture tiles with a short description), urgency 0–3, straining, incomplete emptying, abdominal pain and bloating 0–10, pain relieved by it, blood, mucus, context tags (poor sleep, stress, exercise, travel, new or unusual food, other) and notes. Only the type is required: tap a type, tap Save.
  - Weekly summary (step back a week at a time): bowel movements per day, Bristol type chart with % hard (1–2), normal (3–5) and loose (6–7), average pain and bloating, days with urgency.
  - History with a 7 days / 30 days / All / custom dates filter. Tap an entry to edit it, swipe to delete. Hard and loose entries list the foods logged 6–48 hours before (using each food's logged time, or its date if it has none).
  - **Possible triggers:** foods ranked by how much more often they came 6–48 h before loose stools than before normal ones. A pattern to look into, not a diagnosis.
  - Logging blood shows a banner: *Blood in stool: contact your GP.* (in the entry, on Today and on the Gut log page, for 30 days).
  - **Export CSV** of every gut entry. The gut log is in the JSON backup too. Stored in its own on-device store (added by a database upgrade that leaves existing data untouched).
- **Adding food:** the add-food sheet has five tabs: **Quick log** (type everything you had, right there), Search, My foods, Meals and Scan. It opens on Quick log the first time, then on whichever tab you used last (except Scan, so the camera never starts by itself). Search starts with *Same as yesterday* (one row), your 6 most recent foods (Show more for the rest) and a link to create a custom food.
- **Meal times:** every food you log gets a time, set to the current time by default and changeable with the **Time** field next to Meal (food sheet, Quick log and saved meals). Tap a logged food to change its time. Times show next to each food on Today and meal pages, foods in a meal are listed in the order you ate them, and the food diary export has a Time column. Foods logged before this update have no time.
- **Logging:** by g, ml or custom serving sizes ("1 scoop = 25 g"). Add a serving from any food's sheet with **Add serving size**, and change or delete one with **Edit servings**. Changes save as you type, and deleting has Undo.
- **My foods and saved meals.** My foods holds everything you've created, scanned or saved; tap the star on a food to pin it to the top. Foods log in one tap. Saved meals also log in one tap, or you can adjust the amounts before logging.
- **Sugars and saturated fat:** tracked like a UK label, as "of which" values under carbs and fat. Each has a daily maximum (UK reference intakes: 90 g sugars, 20 g saturates, editable in Settings). The number turns red once you go over. Values come from CoFID and Open Food Facts, or you type them in for custom foods.
- **Settings:** calorie and macro goals (with live "macros add up to X kcal"), water goal, tracked nutrients with their targets and upper limits, **Export / Import JSON** backups, and **Export food diary (CSV)**: a spreadsheet with one row per logged food (date, meal, food, brand, amount, calories, protein, carbs, sugars, fat, saturates and every tracked nutrient), in meal order, with a *Day total* row (including water) after each day. It opens in Numbers, Excel or Google Sheets.
- **Custom foods:** micronutrients are grouped into **Vitamins**, **Minerals** and **Fibre & fats** (the same grouping is used on the Nutrients screen, food details and Settings). Sodium sits under Minerals and is entered in **mg**. If a label only lists salt, sodium (mg) = salt (g) × 400.
- **One-off foods:** when you create a food while adding to a meal, turn off **Save to My foods** to log it just this once without keeping it in your lists. The switch remembers your last choice.
- **Removing logged food:** swipe left on a food in any meal on Today to remove it (Undo appears). You can also do it on the meal's page.
- **Balanced goals:** in Settings, when protein, carbs and fat don't add up to your calorie goal they turn red. Tap **Balance macros** to fit them to the calorie goal (protein is kept; carbs and fat are rescaled in the same proportion), or set the calorie goal to match the macros instead.
- **Deleting:** swipe left on any food or saved meal (Foods screen, or the lists in the add-food sheet) to delete it. A long swipe deletes immediately; a short one reveals a **Delete** button. **Undo** appears for a few seconds. Foods you've already logged stay in your history.
- **Apple Health:** send your daily nutrition and water to Apple Health through an Apple Shortcut. See below.
- **Samsung Health (Android app):** Pithos for Android (`android/`) is the web app in a small Android app that can write to Health Connect, which Samsung Health reads. Today gets a **Send to Samsung Health** card: each meal becomes one Health Connect nutrition record (calories, macros, sugars, saturates, fibre, sodium and the vitamins and minerals Pithos tracks) and water one hydration record. Records are keyed by day and meal, so sending again updates them, and a meal that is now empty is removed. It only writes, never reads. GitHub Actions builds the APK and publishes it at https://github.com/ArmaanKazemi/MacroTracker/releases/download/android/Pithos.apk . On the phone: download it, open it, allow installing from that source; in Samsung Health turn on Health Connect sync for Nutrition and Water. The signing key is in `android/signing/` so updates install over the old app and keep its data.

Design: dark and cinematic. Every screen sits on a deep, heavily blurred "photo" with film grain, a different mood per screen (olive green on Today, amber and smoky blue on Nutrients, blue-grey on Trends, warm amber on Foods and the planner), built in CSS so it works offline. Content goes straight on it: white text, hairline dividers instead of cards, small uppercase Geist Mono labels, big light Geist numbers, lime tags and a lime pill for the main action. The tab bar and sheets are dark glass. There is one look, so the old light/dark switch is gone. All colours are tokens at the top of `app/css/app.css`, and every piece of text on every screen passes WCAG AA against the photo behind it. Fonts are bundled under the SIL Open Font License (see `app/fonts/`).

## Deploying to GitHub Pages

> GitHub Pages is free for **public** repositories. A private repo needs a paid GitHub plan for Pages. Your food log never goes into the repo; it only lives on your phone. So making the repo public exposes only the app's code.

1. **Merge the code into `main`.** Open a pull request from `claude/nutrition-tracker-pwa-yst6gn` into `main` on GitHub and merge it.
2. **Turn on Pages via Actions.** In the repo go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. **Run the deploy.** It runs automatically on every push to `main`. To run it now:
   - Go to **Actions → Deploy to GitHub Pages → Run workflow**.
   - This workflow downloads the latest CoFID spreadsheet from gov.uk and converts it to `app/data/cofid.json`, so the full generic-food database is built into the site.
   - To check it worked, open the *Build CoFID food database* step. It should say `Wrote cofid.json: ~2,900 foods`.
4. **Open your site** at **`https://armaankazemi.github.io/MacroTracker/`** (the address also appears on the workflow run and in Settings → Pages).
5. In the app, go to **Settings → Food database**. It should say "*N generic foods from CoFID…*". If it says "starter set", see *CoFID fallback* below.

### Adding it to your iPhone home screen

1. Open the site in **Safari**. It must be Safari; other iOS browsers can't install web apps.
2. Tap the **Share** button, then **Add to Home Screen**, then **Add**.
3. Launch **Pithos** from the home screen. It opens full-screen, like a native app.
4. Use it once while online, so the app and food database are cached for offline use.
5. The first time you use **Scan**, allow camera access. If the live camera struggles to read a barcode, tap **Take a photo of the barcode**: the iPhone camera focuses better, and Pithos reads the code from the photo.

On Android (Chrome), use **⋮ → Install app** or **Add to Home screen**.

### Apple Health

iPhone web apps can't talk to Apple Health directly. Pithos sends your numbers to an Apple **Shortcut** instead, and the Shortcut writes them into Health. You build the Shortcut once. The app walks you through it: **Settings → Apple Health → How to set it up**.

- Turn on **Show "Send to Health" on Today**, then tap **Send to Health** whenever you want to sync. The Shortcuts app opens briefly; swipe back to Pithos afterwards.
- Only amounts added since your last send are sent, so tapping it more than once never double-counts.
- If a send doesn't arrive, tap **Didn't arrive? Mark as not sent** and send again.
- Sent: calories, protein, carbs, fat, sugars, saturated fat, water, fibre, sodium, potassium, calcium, magnesium, iron, zinc, vitamins A, C, D, K and B12, folate, iodine and selenium. Omega-3s aren't sent, because Health has no type for them.
- Editing or deleting food after sending can't reduce Health from Pithos. Adjust those in the Health app.
- It can't sync automatically in the background. That's an iOS limit for web apps.

### Keep your data safe

Your data lives only on that phone, inside the installed app. Use **Settings → Export JSON** now and then:

- On iPhone this opens the share sheet. Choose **Save to Files**.
- To restore, use **Import JSON**. It replaces everything currently in the app with the backup.
- Deleting the home-screen app or clearing Safari website data erases the app's data. **Export first.**

### Updates

Every deploy stamps a new service-worker version. When you next open the app online, a toast appears saying **Update available → Reload**.

### Checking the CoFID build

The **Check CoFID build** workflow runs whenever the converter changes, and you can also start it by hand from the Actions tab. It downloads the spreadsheet, prints each sheet's layout and lists how many foods have data for each nutrient. Nothing is deployed. If a nutrient suddenly shows 0 foods, gov.uk has changed the spreadsheet's layout.

### CoFID fallback

If the workflow can't fetch the spreadsheet (for example, if gov.uk changes its page), the deploy still succeeds but uses the bundled starter set. To add the full dataset yourself:

1. Download the CoFID `.xlsx` from <https://www.gov.uk/government/publications/composition-of-foods-integrated-dataset-cofid>.
2. Run the converter:
   ```sh
   cd tools && npm install
   node build-cofid.mjs ~/Downloads/<the-file>.xlsx   # writes app/data/cofid.json
   ```
3. Commit `app/data/cofid.json` and push. From then on the workflow keeps using your committed file whenever the download fails.

## Notes on the data

- **CoFID:**
  - Fibre is AOAC fibre where available, otherwise NSP.
  - Vitamin A is retinol equivalents.
  - Vitamin K is K1.
  - Omega-3s come from the "per 100 g food" fatty-acid columns: ALA is C18:3 n-3; EPA + DHA is C20:5 n-3 + C22:6 n-3.
  - Folate is total folate in µg, not DFE, and vitamin A is retinol equivalents, not RAE. Your targets are in DFE and RAE, so treat those two as close approximations.
  - Also read: vitamin E, thiamin (B1), riboflavin (B2), niacin (B3, as niacin equivalents), pantothenate (B5), B6, biotin, phosphorus, copper, manganese, chloride, and retinol (used only for vitamin A's upper limit). CoFID has no choline, chromium, molybdenum or fluoride, so those show **no data** unless you enter them.
  - "Tr" (trace) counts as 0. "N" or blank counts as **no data**.
- **Starter set** (`tools/starter-foods.mjs`): about 75 common foods with *approximate* values. It's used for search only until `cofid.json` exists.
- **Pre-loaded favourites:**
  - Calories and macros come from your labels.
  - Each one is linked to the closest generic food, which supplies the micronutrient estimates (shown as **Est.**).
  - Once the full CoFID file is built, these links automatically point at the real CoFID entries (raspberries, blueberries, Greek yoghurt, linseed, peanut butter, oat drink…).
  - Whey protein and peanut powder aren't in CoFID, so they keep the starter estimates.
  - You can change any link from the food's detail sheet.
- **Raw poultry in CoFID:** CoFID has no "chicken breast, raw". Raw breast is listed as *light meat* and leg/thigh as *dark meat*, so the app shows them as "Chicken, light meat (breast), raw" and "Chicken, dark meat (leg/thigh), raw" (same for turkey), and searching "chicken breast" finds them.
- **Search results:** one list, best match first, mixing your saved foods, CoFID and Open Food Facts products (which arrive a moment later). Ranking favours whole-word matches, the plain/raw food when you don't type a cooking method, and foods you use. UK/US spellings (yoghurt/yogurt) match. If Open Food Facts is slow, a **Try again** link appears under the list.
- **Open Food Facts:** minerals and vitamins are converted from OFF's grams to mg or µg. Sodium comes from salt ÷ 2.5 when only salt is listed. When a product doesn't list a value, it shows **no data**. Branded products rarely list iodine, selenium or omega-3s.
- **Totals:** when some logged foods have no data for a nutrient, the Nutrients screen says so ("2 logged foods have no data for Vitamin K — the real total may be higher").

## Project layout

```
app/                    ← the static site (this folder is what gets deployed)
  index.html, manifest.webmanifest, sw.js
  css/app.css
  js/  app.js (router) · today.js · bodyview.js · body.js · medsview.js · medications.js · views.js · sheets.js · store.js · db.js · fooddb.js · nutrients.js · ui.js · scanner.js
  data/starter.json     ← bundled starter foods (cofid.json is generated)
  vendor/zxing.min.js   ← barcode decoder for iOS (Apache-2.0)
  fonts/                ← Geist + Geist Mono (SIL OFL)
  icons/
tools/                  ← build-cofid.mjs (xlsx → json), starter-foods.mjs, make-icons.mjs
tests/                  ← e2e.mjs (Playwright), cofid-parser.test.mjs, serve.mjs
.github/workflows/deploy.yml
```

There's no build step for the app itself. It's plain HTML, CSS and ES modules.

## Running locally and testing

```sh
node tests/serve.mjs 8080        # then open http://127.0.0.1:8080
cd tools && npm install          # xlsx + playwright
node ../tests/cofid-parser.test.mjs
node ../tests/quickparse.test.mjs   # Quick log text parser
node ../tests/diary.test.mjs        # food diary CSV
node ../tests/gut.test.mjs          # Gut log maths
node ../tests/planner.test.mjs      # Planner & Pantry maths
node ../tests/medications.test.mjs  # medication schedules
node ../tests/samsung.test.mjs      # Samsung Health day payload
node ../tests/body.test.mjs         # weight, BMI, targets and predictions
node ../tests/e2e.mjs            # 53 end-to-end checks on an iPhone-sized viewport
```

The e2e suite covers:

- first-run favourites
- one-tap logging
- generic search and logging by grams
- branded search (Open Food Facts is mocked in tests) with "no data" micros and linking to a CoFID food
- barcode lookup
- editing, moving, deleting and undoing entries
- custom foods entered from per-serving labels
- saved meals, including tweaking amounts before logging
- water (add, custom, undo)
- previous days
- goals and the macro→kcal maths
- daily and weekly micronutrients
- export and import (including rejecting a bad file)
- offline use through the service worker
- sodium limit, upper-limit flags and salt→sodium conversion
- upgrading from v1 data (old targets replaced, new nutrients filled into existing entries)
- no JS errors

If you change app files without going through the workflow, bump `VERSION` in `app/sw.js` so phones pick up the change.
