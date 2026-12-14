# Building signs: research notes and sources

Used by `src/world/signs.ts` (monument signs, rooftop and wall letters) and `src/ui/buildingLabel.ts`.
All sign faces are plain text drawn at load into one canvas atlas in Inter (bundled). No logo artwork is copied.

## ASU campus building signs

- ASU's site design guidelines call for building monument signage at Tempe building entries, courtyards
  and plazas, for wayfinding and identification, and for wayfinding markers at pedestrian portals.
  https://www.asu.edu/fm/documents/project_guidelines/Site-Improvements-Design-Guidelines.pdf
- The facilities sign standard lists exterior building identification signs as one part of a
  standardised exterior campus sign system (with illuminated directories and mall directional signs).
  https://public.powerdms.com/ASU/documents/1549616
- Building ID signs need University Architect (OUA) approval; custom signs are not allowed.
  https://brandguide.asu.edu/execution-guidelines/signage
- Brand type: Neue Haas Grotesk (primary), Arial (digital). Inter Light, thickened, stands in for the grotesk.
  https://brandguide.asu.edu/elements-guidelines/design/fonts
- Brand colours: Maroon #8C1D40, Gold #FFC627, greys #191919 to #FAFAFA.
  https://brandguide.asu.edu/elements-guidelines/design/color
- The public pages give no panel colour or dimensions for the monument signs, so the look (low dark
  charcoal aluminium panel on a concrete plinth, white left-aligned name, short gold rule, small
  "ARIZONA STATE UNIVERSITY" line) follows the common Tempe campus signs as remembered, not a spec.
  Size: 2.4 x 0.8 m face on a 0.28 m plinth, about 1.1 m tall overall.

Placement: one sign per named ASU academic or student building (wings of one complex share a sign),
3 to 7.5 m out from the wall on the side nearest a mapped footpath, off the walk itself, clear of the
entrance canopy, at least 7 m from the next sign. Parking, shops, hotels, churches, city buildings and
private housing get none. Old Main, Hayden Library, Memorial Union, ASU Gammage and Biodesign Institute
(hero landmarks, which draw no name of their own) get one too.

## Rooftop signs seen from "A" Mountain

| Sign | Building (OSM) | Faces | Colour | Status |
|---|---|---|---|---|
| State Farm | Marina Heights #2, #4, #5 | both short ends of the tower top | red, internally lit | verified tenant and sign rules |
| Carvana | Marina Heights #1 | both short ends | Carvana blue | verified tenant (Building 1); exact sign faces not verified |

- Marina Heights sign package (City of Tempe): State Farm is the entity allowed signs at the top of each
  tower, max 2 per building, "mounted at squared off ends of penthouse screen wall", channel letters up
  to 10 ft, internally lit with red LEDs. https://gis.tempe.gov/sign-packages/Marina_Heights.pdf
- State Farm calls red its "signature" colour for the Marina Heights lighting.
  https://www.statefarm.com/newsroom/news-releases/blue-lights-honor-essential-workers
- Carvana HQ: 300 E. Rio Salado Parkway, Building 1, entered from W Marina Heights.
  https://sites.google.com/carvana.com/cx-candidate-resources/prepare-for-your-interview/directions-tempe-az
  and the SEC filing address https://www.sec.gov/Archives/edgar/data/1690820/0001950047-24-002092-index.htm
- Carvana subleased about 350,000 sq ft of Building A from State Farm in 2019 and occupies two Marina
  Heights buildings. https://www.aztechcouncil.org/?p=4955 (and a SkyscraperPage forum quote of the
  Phoenix Business Journal).
- Getty lists aerial footage titled "Carvana and State Farm Office Buildings in Tempe" on Tempe Town Lake.
  https://www.gettyimages.com/detail/video/carvana-and-state-farm-office-buildings-in-tempe-stock-video-footage/1400300398

All four towers are in `public/data/buildings.json` (inside the data bbox), so no extra massing was added.

Dropped (could not verify a current tenant name or side):
- Hayden Ferry Lakeside towers: sign package allows top-of-building tenant names on B1 to B3, but the
  drawings use placeholder names. https://gis.tempe.gov/sign-packages/Hayden%20Ferry%20Lakeside_R.pdf
- 777 Tower at Novus and 100 Mill: sign envelopes only, no tenant.
  https://gis.tempe.gov/sign-packages/777%20Tower%20At%20Novus.pdf
  https://gis.tempe.gov/sign-packages/100%20Mill.pdf
- Desert Financial Arena: the footprint is a 32-sided circle, and flat letters would float off the curve.

## Wall letters (not individually verified)

Mullett Arena and Sun Devil Fitness Complex get pale metal letters on the long face nearest a road,
softly halo-lit at night, as is usual for campus venues. They were not checked against photos.
