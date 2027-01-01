# D02 — separate state and vehicle applicability (2027-01-01)
Original acceptance: combine truck-only screening, passenger chain checkpoint and opposite-direction crash. Change direction, vehicle, tires and towing individually. Apply each state's actual agency rules, preserve unknown eligibility and distinguish carry vs install, link governing source.

Reviewed public authorities (2027-01-01):
- Caltrans passenger chain rules: https://dot.ca.gov/travel/winter-driving-tips/chain-controls
- Caltrans truck and trailer guidance: https://dot.ca.gov/travel/winter-driving-tips/chain-requirements
- Caltrans CWWP code matrix: https://cwwp2.dot.ca.gov/documentation/cc/cc-chart.html
- Caltrans QuickMap: https://quickmap.dot.ca.gov/faq
- NDOT traction rules: https://www.dot.nv.gov/safety/safe-winter-driving/traction-and-chain-requirement-descriptions
- Nevada Legislature NRS 484D.520 / .525: https://www.leg.state.nv.us/NRS/NRS-484D.html#NRS484DSec520
- NDOT recommendation to carry chains: https://www.dot.nv.gov/safety/safe-winter-driving

The R-1 exception in Caltrans passenger/chain guidance uses gross weight less than 6,000 lb, qualifying snow tires on at least two driven wheels, and possession of chains. Trailer towing requires installation even with four-wheel drive; braked trailers require a chained axle. R-2 public description names four-wheel/all-wheel drive with qualifying tires on all four wheels and carrying chains; truck-specific guidance also gives a gross weight below 6,500 lb. The comparison uses the stricter documented qualification and labels the boundary and uncertain classes, not a universal exemption. R-3 has no vehicle exemption. R-1 modified requires separate checkpoint instruction.

TS is a stop for truck screening and possession of the maximum required chain set, not an all-traffic hold, nor proof about installation. TH is truck-trailer hold (distinct from all-traffic HT), TTA/TTS/TTSD have distinct trailer and axle configurations, MIN/MAX refer to truck chain requirements. Passenger controls remain independently visible. Truck classifications and ambiguous notices are marked uncertain; explicit truck-only closure is not a universal closure. Unknown direction and earlier records are not matched current controls. Posted instructions supersede general descriptions.

Nevada's general posted chains-or-snow-tires rule uses gross **or combined gross** weight at or below 10,000 lb (NRS includes the equality boundary), and requires tire chains above 10,000 lb. When required, equipment must cover at least two driven wheels and two braking wheels of trailers equipped or required to have brakes. NDOT describes the stricter Tahoe 4WD/AWD with snow tires rule separately. Carrying chains is NDOT's general recommendation, not a substitute for installation. No California R-levels applied to Nevada. Signs remain posting/location context unless segment/direction is independently confirmed. Exact vehicle/weight/tires/towing eligibility remains user-entered, never confirmed passage.

US-50 scoping: district 3 official chain point inventory read in exact v291 source audit; reviewed named west-side points Sand Flat, Fred's Place, Wright's Lake, Strawberry, Twin Bridges and related points before Echo/Meyers are outside the South Lake Tahoe–Spooner reference. Raw aggregate checkpoint control code lines are not duplicated as highway bulletin claims. No inferred road route or travel time.

The data fields are local to the page; they do not change saved watches or account preferences. Test coverage: tests/vehicle-chain-rules.test.mjs (original combined fixture, independent input change, reverse, threshold/boundaries, unknown and stale/disputed, sign posting direction/context, truck-only closure, explicit west-side scope and raw code exclusion). Controlled tests are not real-world passage or tire verification.
