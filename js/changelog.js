/**
 * changelog.js — AIO Inventory · Release Notes
 * Updated with every deployment.
 */
var CHANGELOG = [
  {
    version: 'v159',
    date: '2026-12-23',
    title: 'Discrepant Serial Flag',
    changes: [
      { type: 'new', text: 'Serials that could not be confirmed against MDM or the AIO dashboard now show a red "Discrepant" chip next to the serial in Stock Holding, Deployed, Serial Lookup, the \u2318K search and Stock Audit. Hover the chip to see the note' },
      { type: 'new', text: 'Stock Holding has a "Discrepant only" filter, and Serial Lookup has a Clear discrepant flag button for editors' },
    ],
  },
  {
    version: 'v158',
    date: '2026-12-22',
    title: 'Pending Deployments: Clearer Selection and Fixes',
    changes: [
      { type: 'improved', text: 'Pending Deployment: ticking a customer ticks all its serials, and unticking any serial clears the customer tick. Serials start unticked' },
      { type: 'improved', text: 'Hover over Confirm Deployed or Cancel to see exactly which serials it will act on' },
      { type: 'fixed', text: 'Cancel now unstages only the ticked serials; the rest stay pending' },
      { type: 'fixed', text: 'A confirmed staged deployment could come back on a slow connection and get confirmed a second time, recording the units as deployed twice. Confirming now saves only that one record, and a unit that is already deployed is never deployed again' },
      { type: 'fixed', text: 'Stage all checks every row before staging anything, so one bad serial no longer leaves the other rows half-staged' },
      { type: 'improved', text: 'If Stage all or Dispatch all can\u2019t go ahead, the reason now stays on screen under the button instead of disappearing after 5 seconds' },
      { type: 'fixed', text: 'Rows staged in the same instant could share an id, so confirming or cancelling one also removed the other' },
    ],
  },
  {
    version: 'v157',
    date: '2026-12-11',
    title: 'Stock Holding: Pending Deploy Filter',
    changes: [
      { type: 'improved', text: 'The Stock Holding status filter can now split in-stock units: \u201cIn stock \u2014 not pending deploy\u201d shows only what\u2019s free to use, and \u201cPending deploy\u201d shows only units staged for a deployment' },
    ],
  },
  {
    version: 'v156',
    date: '2026-11-19',
    title: 'Forecast Graph Product Picker',
    changes: [
      { type: 'improved', text: 'The forecast stock graph opens on the 5 most-used products (most deployments in the last 90 days). A Products dropdown lists every product we hold, most used first with its monthly use, to add or remove lines (up to 8 at once). The legend under the graph is now just a key' },
    ],
  },
  {
    version: 'v155',
    date: '2026-11-19',
    title: 'Forecast Stock Graph',
    changes: [
      { type: 'new', text: 'A line graph of stock per product: units in stock week by week over the last 13 weeks, and a dashed line projecting stock + in transit 26 weeks ahead at each product\u2019s monthly use. An amber glow on a line marks when to order that product and a red glow when an order would land too late. Hover for exact numbers and zones; click a product below the graph to show or hide its line (up to 8 at once)' },
    ],
  },
  {
    version: 'v154',
    date: '2026-11-19',
    title: 'RFQ Ship-To and Vendor Contacts',
    changes: [
      { type: 'improved', text: 'The RFQ\u2019s Ship to name and address can be changed on the page' },
      { type: 'improved', text: 'Picking a vendor on an RFQ shows its address, contact, phone and email. Fill in anything missing right on the page \u2014 it\u2019s saved to that vendor in Catalog \u2192 Suppliers for next time' },
      { type: 'fixed', text: 'Generate PDF & issue no longer hangs. The PDF downloads first, and if saving it fails you\u2019re told why instead of waiting forever' },
    ],
  },
  {
    version: 'v153',
    date: '2026-11-19',
    title: 'Forecast Dashboard',
    changes: [
      { type: 'improved', text: 'Forecast is now a dashboard: headline tiles for units to order, products that will run out or need ordering now, hardware deals signed and projected conversions, then one card per product, most urgent first, with a bar showing how many weeks its stock lasts against its lead time' },
      { type: 'improved', text: 'The inputs (conversion %, units per deal, carry-over, lead time), the HubSpot bundle mapping and the deal lists each have their own tab, and unmapped HubSpot products get a \u201cMap now\u201d shortcut' },
    ],
  },
  {
    version: 'v152',
    date: '2026-11-18',
    title: 'Units Owned by Product',
    changes: [
      { type: 'new', text: 'Overview has a \u201cUnits owned by product\u201d table: for each product, how many are in stock, how many are deployed with customers, and the total of the two' },
    ],
  },
  {
    version: 'v151',
    date: '2026-11-18',
    title: 'RFQs From the Forecast',
    changes: [
      { type: 'new', text: 'Forecast has a \u201cSubmit for RFQ\u201d button: send the Needed quantities (untick or change any) to an admin for approval' },
      { type: 'new', text: 'New Orders \u2192 RFQs page. Admins approve or reject submitted counts; once approved, an editor opens the RFQ and fills it in directly on the page \u2014 vendor, dates, currency, terms, lines and notes \u2014 then issues it. The PDF is saved there for everyone to open and download' },
      { type: 'improved', text: 'Overview lists RFQ counts waiting for your approval or ready to issue' },
    ],
  },
  {
    version: 'v150',
    date: '2026-11-17',
    title: 'Import a PO From File',
    changes: [
      { type: 'new', text: 'Purchase Orders has an \u201cImport from file\u201d button: upload a supplier\u2019s PO, pro-forma or packing list (PDF, photo, Excel or CSV) and the form fills itself \u2014 supplier, PO number, expected date, tax, and each product with its quantity, unit cost and serial numbers. Check it against the document, then place the order as usual' },
      { type: 'new', text: 'Serial numbers imported with an order are filled in automatically when you arrange or split its shipment, instead of placeholder IDs' },
    ],
  },
  {
    version: 'v149',
    date: '2026-11-17',
    title: 'Searchable Product Dropdowns',
    changes: [
      { type: 'improved', text: 'Product dropdowns on Stock In, In Transit, Orders, Stock Out, Stock Audit, Forecast and Edit all properties, plus every supplier and location dropdown, now have a search box \u2014 type any part of the name to filter. The list is sorted A\u2013Z, with Other and \u201cAdd new\u201d at the bottom' },
    ],
  },
  {
    version: 'v148',
    date: '2026-11-17',
    title: 'Forecast: Red & Amber Zones',
    changes: [
      { type: 'improved', text: 'Forecast formula is now Needed = (A + M \u00d7 c%) \u00d7 b + Z: A is the number of hardware deals signed last quarter, so both signed and projected deals use the same per-deal bundle' },
      { type: 'new', text: 'Each product shows its monthly use (the higher of the last 90 days\u2019 deployments and the forecast) and how many weeks stock + in transit covers. Red: runs out inside the product\u2019s lead time (8 weeks unless you set another in the table). Amber: hits zero within 2 weeks after it' },
    ],
  },
  {
    version: 'v147',
    date: '2026-11-16',
    title: 'Per-user Permissions',
    changes: [
      { type: 'new', text: 'Super admins can tick super admin features on for anyone in Manage users \u2192 Permissions: the Forecast page, the Buddy Access page, Edit all properties of a unit, and changing the AIO dashboard from Map Devices. Every change is in the Activity Log' },
      { type: 'improved', text: 'The forecast formula is shown as one equation you fill in, with a key underneath' },
    ],
  },
  {
    version: 'v146',
    date: '2026-11-16',
    title: 'Hardware Forecast',
    changes: [
      { type: 'new', text: 'Integrations \u2192 Forecast (super admins): next quarter\u2019s hardware per product, read from HubSpot. Needed = the hardware on deals signed last quarter + open marketing deals \u00d7 a conversion % \u00d7 the hardware in one converted deal + a carry-over (Z) from last quarter\u2019s order' },
      { type: 'new', text: 'Map each HubSpot bundle (e.g. QSR POS Hardware Bundle) to the inventory products inside it once; unmapped products are flagged. Stock on hand and in transit are shown beside each product so Z can be adjusted for them. Test-account deals are left out' },
    ],
  },
  {
    version: 'v145',
    date: '2026-11-11',
    title: 'AIO Brand Refresh',
    changes: [
      { type: 'new', text: 'The app now uses the official AIO brand kit: a proper favicon and logo, Coolvetica headings, and Electric Blue for informational status (Ordered, Needs Testing, Transfers)' },
      { type: 'new', text: 'Overview tiles and stat cards have the brand\u2019s accent bar, and status badges are fully rounded pills' },
    ],
  },
  {
    version: 'v144',
    date: '2026-11-04',
    title: 'Remove MFA for a Buddy Account',
    changes: [
      { type: 'new', text: 'Buddy Access (super admins) has a Remove MFA box: type an AIO Buddy account\u2019s email and they can sign in to the AIO dashboard with just their password, without an emailed code. It only works for an email on the dashboard\u2019s buddy list, and each removal is in the Activity Log' },
    ],
  },
  {
    version: 'v143',
    date: '2026-11-04',
    title: 'Move a Restaurant\u2019s Devices in One Go',
    changes: [
      { type: 'new', text: 'Map Devices \u2192 Move restaurant (super admins): pick a From and a To restaurant and every POS, kiosk, KDS and menu board registered at the first moves to the second with one button \u2014 handy for the demo room. It reads the AIO dashboard\u2019s own device list, so devices inventory doesn\u2019t know about move too. Untick any you want to leave behind' },
      { type: 'new', text: 'Each device moves one at a time and shows its own result. If a device can\u2019t be created at the new restaurant it is put back where it was. Names and payment terminals go with it; printers stay put, and inventory isn\u2019t changed' },
    ],
  },
  {
    version: 'v142',
    date: '2026-11-03',
    title: 'Churn a Restaurant',
    changes: [
      { type: 'new', text: 'When a restaurant leaves, open it in Stock Deployed \u2192 Restaurants and press Churn restaurant (anyone who can edit). You review the units coming back and the devices that will be removed from the AIO dashboard, choose where the units return to, then type the restaurant name to confirm' },
      { type: 'new', text: 'Churning deletes the restaurant\u2019s devices in the AIO dashboard, then returns every unit to stock flagged Needs Testing with its cost kept, and unlinks the restaurant from the dashboard. If any dashboard device can\u2019t be removed, nothing in inventory changes and you can run it again to retry' },
    ],
  },
  {
    version: 'v135',
    date: '2026-11-02',
    title: 'Search Everywhere and Tidier Pages',
    changes: [
      { type: 'new', text: 'Search boxes on Purchase Orders, In Transit, Warehouse Transfers and Shipment History, so you can find an order, shipment or transfer by typing part of its name, supplier or serial number' },
      { type: 'improved', text: 'Products and Suppliers are now compact tables you can search. The add and edit form opens only when you need it. Suppliers also show how many orders you\u2019ve placed and your total spend with each' },
      { type: 'improved', text: 'Stock Holding now starts with the serial number table. The Breakdown by product section is a drawer that stays closed until you open it' },
      { type: 'improved', text: 'Reports: the category, product and location tables are now one Stock value panel with a Category / Product / Location switch. The Low stock panel is gone, because low stock is on the Overview page' },
      { type: 'improved', text: 'The RMA page is now part of RMA / Total Loss. That page also lists in-stock units waiting to be returned, and you can filter by status. Old RMA links take you there' },
      { type: 'improved', text: 'Networking shows the last results straight away and refreshes in the background, with an Updated N min ago line so you can see how fresh it is' },
    ],
  },
  {
    version: 'v134',
    date: '2026-11-02',
    title: 'A New Look: Sidebar, Overview and \u2318K Search',
    changes: [
      { type: 'new', text: 'A menu down the left side replaces the top menus. Every page is always visible, grouped by what it does, with counts next to the busy ones. Stock In and Stock Out buttons sit top right on every page for anyone who can edit. On phones the menu slides in from a button' },
      { type: 'new', text: 'The Overview page now shows the whole life of your stock as a strip: Ordered \u2192 In transit \u2192 In stock \u2192 Deployed \u2192 Servicing. Click any step to open it. Beneath it, a Needs attention list shows low stock, shipments due or overdue, staged deployments and transfers in flight, and replaces the old low-stock banner' },
      { type: 'new', text: 'Press \u2318K (Ctrl+K on Windows) or click Find a serial in the sidebar, from any page, to search any part of a serial number. You see its status and recent history, and Enter opens it in Serial Lookup' },
    ],
  },
  {
    version: 'v133',
    date: '2026-11-02',
    title: 'Networking: SIMs & IMEIs, and a Tidier Menu',
    changes: [
      { type: 'new', text: 'New Networking page (Integrations \u2192 Networking, admins): every SIM in a UniFi LTE backup unit, with the UniFi site, its IMEI, SIM number (ICCID), carrier, APN, signal, and whether that site is running on LTE right now because its main internet is down. Any SIM whose APN isn\u2019t exactly \u201cBroadband\u201d or whose auth type isn\u2019t none is flagged in red and listed first, with filters for wrong APN / auth, not connected, on LTE now and offline. Read from UniFi only' },
      { type: 'improved', text: 'The top menu is shorter: Map Devices, Networking and Buddy Access are under a new Integrations menu; Stock In and Stock Out joined Stock Holding and the rest under Stock; and What\u2019s New is under Records (the version number in the corner also opens it)' },
    ],
  },
  {
    version: 'v132',
    date: '2026-10-28',
    title: 'HubSpot Quotes & Invoices on Stock Out',
    changes: [
      { type: 'new', text: 'Stock Out now shows the customer\u2019s HubSpot quotes and invoices as soon as you enter the account, before you scan anything, so you can see what to pick. Each one has a link to its HubSpot record and to the customer-facing quote or invoice page. Quotes and invoices linked to the company\u2019s deals are included. An account not yet linked to HubSpot shows a Link button' },
    ],
  },
  {
    version: 'v131',
    date: '2026-10-27',
    title: 'Bulk Move to Total Loss',
    changes: [
      { type: 'new', text: 'Servicing\u2019s bulk selection can now also send ticked items to Total Loss in one go, with the new \u201cMove to Total Loss\u201d button next to \u201cMove to RMA\u201d. RMA items can be ticked too, e.g. when the supplier rejects an RMA' },
    ],
  },
  {
    version: 'v130',
    date: '2026-10-27',
    title: 'Bulk Move to RMA & Filtered Exports',
    changes: [
      { type: 'new', text: 'Servicing has checkboxes on Needs Testing and Faulty items: tick several (or tick the header box to select everything shown) and press \u201cMove to RMA\u201d to send them all to RMA at once' },
      { type: 'improved', text: 'Export CSV on Stock Holding and Deployed, and Export Excel on Deployed, now download only the items your search and filters are showing, instead of the whole inventory' },
    ],
  },
  {
    version: 'v129',
    date: '2026-10-27',
    title: 'Stuck Serials in the Discrepancy Report',
    changes: [
      { type: 'fixed', text: 'Mapping a POS or kiosk with no payment terminal from Map Devices no longer leaves it half-created: before, it never appeared in the AIO dashboard, yet adding it there said \u201cSerial number already exists\u201d' },
      { type: 'new', text: 'The Map Devices discrepancy report has a Stuck serials section: every serial the AIO dashboard counts as taken but has no device for, with the tenant and location it is stuck at, so the backend team can clear them' },
    ],
  },
  {
    version: 'v128',
    date: '2026-10-26',
    title: 'Buddy Access Picker',
    changes: [
      { type: 'new', text: 'Super admins get a Buddy Access view: search for an AIO Buddy account by name or email, then search every restaurant on the AIO dashboard and add the ones that account can\u2019t see yet. It only adds access \u2014 existing access is never removed \u2014 only edits existing buddy accounts, and rolls the account back if the dashboard drops anything' },
    ],
  },
  {
    version: 'v127',
    date: '2026-10-21',
    title: 'Paste Serials to Dispatch',
    changes: [
      { type: 'new', text: 'Warehouse Transfers has a \u201cPaste serials to dispatch\u201d button: paste a whole list of serial numbers and dispatch them to another warehouse in one go, instead of ticking each row. Serials that aren\u2019t in stock are listed and skipped' },
    ],
  },
  {
    version: 'v126',
    date: '2026-10-20',
    title: 'Payment Terminals in the Discrepancy Report',
    changes: [
      { type: 'new', text: 'The Map Devices discrepancy report now checks AMS1 payment terminals against the AIO dashboard: terminals paired at a different restaurant than inventory says, paired but still in stock, paired but never received, and deployed but not paired to any device. Each row shows which POS or kiosk it is on, with the same one-click fixes as the rest of the report' },
      { type: 'improved', text: 'Sections you expand in the discrepancy report stay open after you run a fix' },
    ],
  },
  {
    version: 'v125',
    date: '2026-10-19',
    title: 'Back Button Works',
    changes: [
      { type: 'fixed', text: 'The browser and mouse Back button now steps back through the pages you visited instead of leaving the app. Forward works too' },
      { type: 'new', text: 'Each page has its own address (for example \u2026/#stock-list), so a refresh keeps you where you were and a link can open straight to a page' },
      { type: 'improved', text: 'Camera barcode scanning has been retired, including the \u201cScan\u201d button in Stock Count, which no longer worked. Typing, pasting and USB or Bluetooth barcode scanners work exactly as before' },
    ],
  },
  {
    version: 'v124',
    date: '2026-10-19',
    title: 'UniFi on Each Restaurant, and Hiding Non-Customers',
    changes: [
      { type: 'new', text: 'Super admins can mark a name as \u201cNot a customer\u201d straight from Map Devices \u2014 on its card or on its page. Use it for people, warehouses, and test or write-off buckets. It disappears from Map Devices, the discrepancy report and HubSpot mapping; its units in inventory don\u2019t change' },
      { type: 'new', text: 'The \u201cNot customers\u201d filter lists everything hidden this way, with a button to restore each one' },
      { type: 'new', text: 'A customer\u2019s page in Map Devices now lists its UniFi gear: every Ubiquiti unit deployed to it with its UniFi site, name and online status, plus anything else live at that site that inventory has somewhere else. Super admins can record in-stock units found there as dispatched with one click' },
    ],
  },
  {
    version: 'v123',
    date: '2026-10-19',
    title: 'Map Devices to the AIO Dashboard',
    changes: [
      { type: 'new', text: 'New Map Devices tab. It lists every customer with deployed or staged hardware next to the AIO dashboard restaurant it belongs to, and how many of its POS terminals, KDS screens, kiosks and menu boards are still missing there. Printers are left out \u2014 they find their restaurant by IP address on site, not by serial. Open a customer and one button registers them all at that restaurant, so each device finds its restaurant the first time it is switched on' },
      { type: 'new', text: 'Adyen AMS1 terminals are paired with a POS or kiosk as part of mapping. With one of each it pairs them for you; with more, pick which terminal goes on which device first' },
      { type: 'new', text: 'Each customer is linked once to a dashboard restaurant (tenant and location). The app suggests the link from devices already registered there or from the number in the customer’s name, and remembers it once confirmed' },
      { type: 'new', text: 'After staging or dispatching, a prompt in the corner takes you straight to mapping that customer’s devices' },
      { type: 'new', text: 'Super admins get a discrepancy report: units the dashboard has at a different restaurant, units it has registered that inventory still shows in stock, and deployed units it doesn’t have at all. Each comes with a fix — move it in the dashboard, update inventory, or remove it from the dashboard. Every change is written to the Activity Log' },
      { type: 'new', text: 'UniFi is reconciled too. Map Devices shows how many of each customer\u2019s Ubiquiti units are online in UniFi, and the super admin report lists Ubiquiti gear that is live at a customer\u2019s site but still in stock in inventory, sitting at a site that belongs to another customer, never received into inventory, or deployed but not found in UniFi \u2014 with a one-click inventory fix where it can tell which customer is right. Template and QA consoles are left out, and UniFi is only read, never changed' },
      { type: 'new', text: 'Super admins can move a registered device to any other restaurant, in any tenant: \u201cMove\u2026\u201d on a mapped device, or \u201cMove here\u201d on one registered somewhere else. A POS or kiosk keeps its payment terminal, and if the move fails half-way the device is put back where it was' },
      { type: 'improved', text: 'Customers show as cards with chips (to map, mapped, elsewhere, staged, UniFi online), with quick filters, and the discrepancy report has its own tab' },
      { type: 'improved', text: 'Admins can open Map Devices to look; only a super admin can map, fix, or see the discrepancy report' },
    ],
  },
  {
    version: 'v122',
    date: '2026-10-16',
    title: 'Paused Stock Counts Resume Correctly',
    changes: [
      { type: 'fixed', text: 'Resuming a paused stock count could bring back an older save instead of the one you just paused — losing the serials scanned since. Resume (and Export missing) now always use your latest paused count' },
    ],
  },
  {
    version: 'v121',
    date: '2026-10-16',
    title: 'See Unexpected Serials in a Stock Count',
    changes: [
      { type: 'improved', text: 'In a stock count, click the “unexpected” count (while counting, or on the Unexpected serials card in the report) to see every unexpected serial. Each one shows its product, location and what the system knows about it — never received, deployed (with customer and date), RMA, total loss, in transit, or in stock but not on the count list' },
      { type: 'improved', text: 'Copy the serials on their own, or copy them with their details to paste straight into Excel' },
    ],
  },
  {
    version: 'v120',
    date: '2026-10-13',
    title: 'Super Admin Role',
    changes: [
      { type: 'new', text: 'New Super admin role. A super admin can change any property of any unit in stock or dispatched \u2014 serial number, product, location, received date, supplier, PO, cost, used flag, condition and testing details, and for dispatched units the customer, dispatch date, ref and who dispatched it. Open the unit in Serial Lookup and click \u201cEdit all properties\u201d' },
      { type: 'new', text: 'Every super admin edit needs a reason and is written to the Activity Log with the old and new value of each field, the reason, and the unit\u2019s movement history as it was before the change. Super admin entries are flagged in the log' },
      { type: 'new', text: 'Only a super admin can make someone a super admin, or change or remove one. Admins keep everything they could do before' },
    ],
  },
  {
    version: 'v119',
    date: '2026-09-30',
    title: 'Activity Log',
    changes: [
      { type: 'new', text: 'Every change made in the app is now recorded in a permanent activity log \u2014 stock in and out, deployments, transfers, purchase orders, shipments, costs, condition changes, audits, deleted or renamed serials, user role changes, and sign-ins. Each entry is stamped with the Microsoft account that made it and the time, so it no longer depends on what someone typed in a "by" box' },
      { type: 'new', text: 'Entries can\u2019t be edited or deleted by anyone, administrators included. Administrators can view the log under Records \u2192 Activity Log, filter it by person, date or serial number, and export it to Excel' },
    ],
  },
  {
    version: 'v118',
    date: '2026-09-30',
    title: 'Partial Serial Search',
    changes: [
      { type: 'improved', text: 'Serial Lookup no longer needs the whole serial number. Type the last few digits (or any part of it) and every matching serial is listed with its product, status and location \u2014 click one to open it. If only one serial matches, it opens straight away' },
      { type: 'fixed', text: 'Search boxes on the stock, deployed, servicing, RMA, total loss and history views now ignore stray spaces before or after what you type, so a pasted or scanned value no longer comes back with no results' },
    ],
  },
  {
    version: 'v117',
    date: '2026-09-15',
    title: 'Safari Sign-In Fix',
    changes: [
      { type: 'fixed', text: 'Signing in with Microsoft now works in Safari. The Microsoft window would open and accept your account, then sit there loading until it gave up and dropped you back at the login screen with no explanation \u2014 Safari blocks the step where the Microsoft window hands your sign-in back to the app, because the two were on different addresses. They are now on the same address, so there is nothing left for Safari to block' },
      { type: 'fixed', text: 'When sign-in does fail, the login screen now says why instead of quietly resetting the button, and includes a short code you can pass to an administrator' },
    ],
  },
  {
    version: 'v116',
    date: '2026-09-15',
    title: 'Sign In With Your AIO Microsoft Account',
    changes: [
      { type: 'new', text: 'The inventory app now signs you in with your AIO Microsoft account \u2014 the same one you use for Outlook and Teams. There is one button on the login screen and no password to remember, reset or share. If you are already signed in to Microsoft on that machine, you will usually go straight through' },
      { type: 'new', text: 'Your existing account comes with you. The first time you sign in with Microsoft, the app finds the account you already had and joins the two together, so your name, your role and everything you have recorded stay exactly as they were. There is nothing to migrate and nothing to re-enter' },
      { type: 'new', text: 'Anyone at AIO can now sign in and see the inventory without waiting for an account to be created for them. They arrive as View only \u2014 able to look at stock, deployments and history, but not change anything \u2014 and an admin grants Editor or Admin access from Manage users when they need it' },
      { type: 'improved', text: 'Manage users is simpler as a result. Instead of creating an account with a temporary password, admins can pre-assign a role to someone\u2019s work email, and that person lands as an Editor or Admin the first time they sign in rather than as View only' },
      { type: 'improved', text: 'Passwords are gone from the app entirely \u2014 no password box, no "forgot password", no reset emails. Removing someone from Manage users still takes their access away, and they cannot get back in by signing in with Microsoft afterwards' },
    ],
  },
  {
    version: 'v114',
    date: '2026-09-11',
    title: 'A New Look, Matching the AIO Dashboard',
    changes: [
      { type: 'improved', text: 'The whole app has been restyled to match the AIO product dashboard, so Inventory now looks like the rest of AIO rather than a separate tool. Poppins replaces the old typeface, coral replaces purple as the accent, and the dark blue header is now white with the AIO mark in coral. Nothing moved — every page, button, menu and column is exactly where it was, and every number means what it did before' },
      { type: 'improved', text: 'Cards and panels are flat now: a thin border instead of a drop shadow, with grey tiles sitting inside white cards. Tables are calmer too — taller rows, lighter dividers, no more shouty uppercase column headings — which makes long stock and history lists easier to read down' },
      { type: 'improved', text: 'Colour is used far more sparingly. Coral appears on the active tab, the main button on a page and links; everything else that used to be a solid block of colour — location tags, row buttons on Pending Deployment — is now a quiet tint, so the numbers stand out instead of the chrome' },
      { type: 'fixed', text: 'Keyboard focus is visible again. Tabbing through a form now draws a clear coral ring around the field or button you are on, instead of the near-invisible outline it drew before' },
      { type: 'fixed', text: 'The main buttons now visibly respond when you hover them, and the web font the app asks for actually loads — it was being ignored, so every screen had quietly been falling back to the system typeface' },
    ],
  },
  {
    version: 'v113',
    date: '2026-09-02',
    title: 'Rename a Location',
    changes: [
      { type: 'new', text: 'Stock Holding has a "✎ Rename location" button. Pick an existing location and give it a new name, and every movement, shipment and warehouse transfer that referenced it — past and present — is updated to match, so fixing a typo or renaming a warehouse no longer means it shows up under two different names. Renaming onto an existing location\'s name merges the two' },
    ],
  },
  {
    version: 'v112',
    date: '2026-09-01',
    title: 'Link a Customer to HubSpot as You Deploy',
    changes: [
      { type: 'new', text: 'Staging or dispatching stock to an account that has never been linked to HubSpot now opens a company picker straight away. Type to search the HubSpot portal, pick the right company — locations show their city and state, so the right branch of a chain is obvious — and the link is saved. Only linked accounts appear in the nightly HubSpot sync, so this is what gets deployed hardware onto the company record' },
      { type: 'new', text: 'Names that are not customers at all — warehouses, staff vehicles, write-off buckets, test rows — can be marked "Not a customer" once, and the picker never asks about them again' },
      { type: 'fixed', text: 'When two account names in inventory point at the same HubSpot company — a renamed account, or a pair like "Sammy G\'s" and "Sammy G\'s Pizza" — the nightly sync now adds their hardware together. Previously each name was written separately and the last one overwrote the rest, so the company record showed one name\'s units instead of the total' },
      { type: 'improved', text: 'The admin HubSpot mapping panel has a "Find" button on every row, so existing accounts can be linked by searching instead of hunting for the Company ID in a HubSpot URL' },
    ],
  },
  {
    version: 'v111',
    date: '2026-08-27',
    title: 'Every Warehouse Shows When Dispatching Stock',
    changes: [
      { type: 'improved', text: 'The Location list when dispatching stock now shows every warehouse, not only the ones holding the selected product. A warehouse with nothing in it reads "(0 in stock)" and cannot be picked, instead of vanishing from the list — so a missing warehouse no longer looks like the app forgot it exists, it reads as "no stock of this product recorded here"' },
    ],
  },
  {
    version: 'v110',
    date: '2026-08-19',
    title: 'Warehouse Transfers Get Their Own Page',
    changes: [
      { type: 'improved', text: 'Warehouse transfers now have their own nav item under Stock Info, with a count of everything in flight on the button. The panel used to be tucked inside In Transit and only appeared once a transfer existed, so there was no way to find the feature before using it' },
      { type: 'improved', text: 'In Transit now counts only supplier shipments, and Warehouse Transfers counts only stock moving between warehouses — the same units are no longer counted twice across two menu items' },
    ],
  },
  {
    version: 'v109',
    date: '2026-08-18',
    title: 'Move Stock Between Warehouses',
    changes: [
      { type: 'new', text: 'Stock can now be moved between warehouses, with a dispatch and receive protocol like a supplier shipment. In Stock Holding, tick items and hit "⇄ Dispatch selected" — or filter by location and use "⇄ Dispatch all N units at <location>" to move a whole warehouse. The units leave stock at the source immediately and sit in flight until they land' },
      { type: 'new', text: 'In Transit has a new "⇄ Warehouse transfers in flight" panel. Receive the whole load, or "Receive part…" to tick off only what actually turned up on the truck — the rest stays in flight until it arrives. "✕ Cancel" puts the remaining units back into stock at the source warehouse' },
      { type: 'new', text: 'For a move that already happened before anyone recorded it, tick "Already arrived" in the dispatch box and it is dispatched and received in one step, with both legs still logged' },
      { type: 'improved', text: 'Nothing gets lost or double-counted in flight: units on a truck are counted as In Transit (not Stock Holding, not Deployed), cannot be dispatched, deployed or received a second time, and are left out of stock counts so an audit at either warehouse is not thrown off' },
      { type: 'improved', text: 'A unit keeps its condition, cost, PO link, test details and original received date across a move, so a transfer never resets a unit\'s age or makes a faulty unit look like new stock. A reorder threshold set at the old warehouse is carried over to the new one' },
      { type: 'improved', text: 'Transfers are counted separately from receipts and dispatches everywhere — History (new "⇄ Transfers" filter), the dashboard totals, Stock Deployed, the accountant exports and the executive dashboard feed. Moving stock between warehouses never looks like a customer deployment' },
    ],
  },
  {
    version: 'v108',
    date: '2026-08-17',
    title: 'In Transit — Close a Delivery Without Adding Stock',
    changes: [
      { type: 'new', text: 'New "✓ Already in Stock" action on in-transit shipments and on in-transit purchase orders. It clears the shipment from In Transit and marks the order received without creating any stock — for deliveries that arrived a while ago and were already entered into the system by hand. Previously the only options were Receive (which added the units a second time, showing the product as double) or Cancel (which erased the shipment record)' },
      { type: 'improved', text: 'Shipment History labels these as "Delivered · no stock added" so they are not mistaken for a normal receipt' },
    ],
  },
  {
    version: 'v107',
    date: '2026-08-17',
    title: 'Stock In — Double-Count Warning for Non-Serialised Stock',
    changes: [
      { type: 'fixed', text: 'Receiving serials for a product that already has non-serialised units in stock at the same location now warns before saving. This happens when a shipment is received without serials (creating placeholder units) and the real serials are later entered through Stock In — both sets counted, so the product showed roughly double. The existing duplicate checks only compared exact serial numbers, so they could not see it. The warning can be dismissed if the units genuinely are separate' },
    ],
  },
  {
    version: 'v106',
    date: '2026-08-04',
    title: 'Database Capacity — Storage Split',
    changes: [
      { type: 'new', text: 'The inventory database was approaching Firestore\'s 1MB per-document limit. The two biggest, ever-growing datasets can now be split into their own storage: the movements ledger moves to its own document and count history to one document per count (effectively unlimited room). Admins: the yellow capacity banner has a "Split the database now" button — one click migrates everything safely, then ask everyone to refresh the app' },
      { type: 'improved', text: 'The capacity warning now shows which data is using the space and reports the true main-database size. After the split, anything an old, un-refreshed tab writes back is automatically absorbed into the new storage' },
    ],
  },
  {
    version: 'v105',
    date: '2026-08-04',
    title: 'Stock Count — Completing a Count No Longer Duplicates It',
    changes: [
      { type: 'fixed', text: 'Completing a count now clears its auto-saved in-progress copy. Previously the finished count came back as a resumable "paused" count (banner + admin Active Counts panel), and completing that copy created a duplicate entry in Count History' },
      { type: 'fixed', text: 'Resuming a completed count from history and finishing it now updates the original history record in place instead of adding a second one. Serials already written off on that count stay written off instead of reappearing as missing' },
    ],
  },
  {
    version: 'v104',
    date: '2026-08-03',
    title: 'Stock Count — Date Scope Visible Everywhere',
    changes: [
      { type: 'new', text: 'Counts done with a "Received on/before" date filter now show that date everywhere after the fact: the variance report header, the count history table, the historical report view, the missing-stock review modal, the active-count scope label, and the exported CSV. Previously there was no way to tell what date range a completed count had covered' },
    ],
  },
  {
    version: 'v103',
    date: '2026-07-30',
    title: 'Stock Count — Received-Date Filter',
    changes: [
      { type: 'new', text: 'Stock Count setup now has a "Received on/before" date filter — pick a date and the count list only includes stock received up to that day, so untouched recent shipments (e.g. a whole room of new stock) can be left out of a physical count. Serials received after the cutoff still warn as "in stock but not in your count list" if scanned by mistake' },
      { type: 'fixed', text: 'Variance report "Value at risk" now uses the true average unit cost of in-stock items — previously it divided the whole product\'s stock value by only the counted units, which inflated the figure when counting a subset' },
    ],
  },
  {
    version: 'v102',
    date: '2026-07-15',
    title: 'Serial Rename Safety — No More Vanishing Units',
    changes: [
      { type: 'fixed', text: 'Editing/adding a serial number now blocks any serial that is already in use anywhere — deployed, in transit, RMA, total-loss or in stock — not just in-stock ones. Renaming a unit onto a serial already deployed to a customer used to silently make the unit disappear from stock; it now shows a clear error naming where that serial is already used' },
      { type: 'fixed', text: 'Repaired the HK1 RBOX D8 stock at San Jose: several units had been collapsed onto serial ADRB0AAHE00047 (deployed to Con Azucar - Gilroy), hiding them from the count. Recovered units are now distinct rows — 13 show as "+ Add serial" and need their real serial read off the device' },
    ],
  },
  {
    version: 'v101',
    date: '2026-04-15',
    title: 'Order Status Fix — Partial Shipments',
    changes: [
      { type: 'fixed', text: 'Order status no longer jumps to "Received" when a partial shipment arrives — it now compares actual received quantities against ordered quantities and stays "Partial" until everything has come in' },
      { type: 'fixed', text: 'Central Computers order corrected back to Partial — UMR-Industrial (10 units) and U-LTE-Backup Pro remaining (22 units) still outstanding and available to arrange/receive' },
    ],
  },
  {
    version: 'v100',
    date: '2026-04-15',
    title: 'Receive Shipment — Serial Number Scanning',
    changes: [
      { type: 'fixed', text: 'Receive Shipment modal now prompts for real serial numbers when a shipment contains NS- auto-generated placeholders — no more silent placeholder receipt' },
      { type: 'improved', text: 'Serial scanner per product line on receive: scan/type + Enter, bulk paste supported; leave blank for genuine non-serialised items to keep placeholder IDs' },
    ],
  },
  {
    version: 'v99',
    date: '2026-04-15',
    title: 'Part Shipment — Per-Product Include/Exclude Toggle',
    changes: [
      { type: 'improved', text: 'Split Shipment modal — each product now has a "✕ Not in this shipment" toggle button; excluded products are greyed out and skipped, no more typing 0 to exclude' },
      { type: 'improved', text: 'Receive Part modal — same "✕ Not in this delivery" toggle per product, leaving skipped items in transit' },
    ],
  },
  {
    version: 'v98',
    date: '2026-04-15',
    title: 'Part Shipment & Receive — UX Fixes',
    changes: [
      { type: 'fixed', text: 'Receive Part modal now finds shipment by PO number when orderId link is missing — no more "no active shipments" false negatives' },
      { type: 'improved', text: 'Receive Part modal — per-product "✕ Not in this delivery" button to exclude items that didn\'t arrive; they stay in transit' },
      { type: 'improved', text: 'Split Shipment — quantity can now be set to 0 to exclude a product from the current dispatch; only included items register as in transit' },
      { type: 'fixed', text: 'Order status now correctly updates to received even when shipment was created without orderId link (PO number fallback)' },
    ],
  },
  {
    version: 'v97',
    date: '2026-04-15',
    title: 'Navigation Fix',
    changes: [
      { type: 'fixed', text: 'Broken regex in split-shipment scanner caused app.js to fail loading entirely — navigation and all event wiring now works correctly' },
    ],
  },
  {
    version: 'v96',
    date: '2026-04-15',
    title: 'Partial Receive — Split Shipments from Orders',
    changes: [
      { type: 'new', text: 'In-transit orders now remain visible in the All Orders panel — no longer disappear after Arrange Shipment' },
      { type: 'new', text: '✂ Receive Part button on in-transit orders — receive a subset of units from a shipment, scanning real serial numbers on arrival to replace auto-generated placeholders' },
      { type: 'new', text: 'Receive All button on in-transit orders — quick-receive the full shipment directly from the Orders view without switching to the In Transit tab' },
      { type: 'improved', text: 'Serial scanner in partial receive modal supports type/scan + Enter and bulk paste, same as other scan flows' },
    ],
  },
  {
    version: 'v92',
    date: '2026-04-08',
    title: "Navigation Tidy-up — Records Group",
    changes: [
      { type: 'improved', text: 'Reports, Serial Lookup and History consolidated under a new "Records" dropdown — nav bar is now significantly cleaner' },
    ],
  },
  {
    version: 'v91',
    date: '2026-04-08',
    title: "Navigation Tidy-up — Catalog Group",
    changes: [
      { type: 'improved', text: 'Products and Suppliers consolidated under a new "Catalog" dropdown — keeps the top nav clean' },
    ],
  },
  {
    version: 'v90',
    date: '2026-04-08',
    title: "Changelog / What's New Page",
    changes: [
      { type: 'new', text: "What's New page added to the nav — shows full release history with version, date and colour-coded change badges" },
      { type: 'new', text: "changelog.js file introduced — updated with every deployment so users always see current release notes" },
    ],
  },
  {
    version: 'v89',
    date: '2026-04-08',
    title: 'Shipment History & Document Uploads',
    changes: [
      { type: 'new',  text: 'Shipment History tab added under Orders — shows all received shipments with full product breakdown and landed costs' },
      { type: 'new',  text: 'Document uploads — attach PDFs, images and documents to active and received shipments via Firebase Storage' },
      { type: 'new',  text: 'Delete button on Shipment History cards — removes the record without affecting received stock' },
      { type: 'improved', text: 'Purchase Orders tab now shows only pending and cancelled orders — in-transit and received orders move to their own views' },
      { type: 'improved', text: 'Receiving a shipment now automatically marks the linked purchase order as received' },
      { type: 'improved', text: 'Order flow clarified: Purchase Orders → In Transit → Shipment History' },
    ],
  },
  {
    version: 'v88',
    date: '2026-04-07',
    title: 'Audit & Stock Count Improvements',
    changes: [
      { type: 'new',  text: 'Audit system supports NS- (no-serial) items throughout the count and variance flow' },
      { type: 'new',  text: 'Missing serials at count time are written off as lost stock via isLost OUT movements' },
      { type: 'new',  text: 'Audit CSV export added to variance report' },
      { type: 'improved', text: 'Deployed stock explicitly excluded from stock counts — deployed items are at customer sites' },
      { type: 'improved', text: 'Paused audits persisted per user so count progress is not lost on refresh' },
    ],
  },
  {
    version: 'v80',
    date: '2026-03-28',
    title: 'Purchase Orders & Freight Cost Splitting',
    changes: [
      { type: 'new',  text: 'Purchase Orders tab — place orders with supplier, products, quantities and unit costs' },
      { type: 'new',  text: 'Freight cost splitting — freight is distributed proportionally across product lines by value, updating landed cost per unit' },
      { type: 'new',  text: 'Price locking — unit costs are locked at order time and carried through to stock receipt' },
      { type: 'new',  text: 'Arrange Shipment workflow — converts a purchase order into an In Transit shipment' },
      { type: 'new',  text: 'Tax support on orders — GST/VAT amount, rate and reference stored and shown in order breakdown' },
    ],
  },
  {
    version: 'v70',
    date: '2026-03-15',
    title: 'Workshop, Servicing & RMA',
    changes: [
      { type: 'new',  text: 'Servicing view — stat cards and per-product breakdown with cost column for items under repair' },
      { type: 'new',  text: 'Servicing outcomes: Working / Fail-RMA / Fail-Total Loss' },
      { type: 'new',  text: 'RMA and Total Loss views with dispatch tracking' },
      { type: 'new',  text: 'Workshop navigation group consolidating Servicing, RMA and Total Loss' },
      { type: 'improved', text: 'Recall to servicing from Stock Holding with reason capture' },
    ],
  },
  {
    version: 'v60',
    date: '2026-03-05',
    title: 'Stock Holding Conditions & SmartSelect',
    changes: [
      { type: 'new',  text: 'Stock Holding dashboard — per-product breakdown by condition: ✅ Working / 🔬 Testing / ⚠ Faulty / ⛔ RMA / 🗑 TL' },
      { type: 'new',  text: 'Working condition explicitly excludes items with any condition flag' },
      { type: 'new',  text: 'SmartSelect applied to supplier and location fields across Stock In, In Transit and modals' },
      { type: 'new',  text: 'Condition pills on serial detail view with one-click updates' },
      { type: 'improved', text: 'Batch IN condition bleed bug fixed — conditions are now tracked per-serial' },
    ],
  },
  {
    version: 'v50',
    date: '2026-02-20',
    title: 'Suppliers, Products & Navigation Groups',
    changes: [
      { type: 'new',  text: 'Suppliers tab — manage supplier records with contact info, notes and order history auto-population' },
      { type: 'new',  text: 'Products tab — dynamic product management with categories and default thresholds' },
      { type: 'new',  text: 'Grouped navigation dropdowns: Stock Movements, Stock Info, Workshop, Orders' },
      { type: 'new',  text: 'No-serial product support — NS- prefix items handled throughout all views' },
      { type: 'improved', text: 'Product dropdown repopulates correctly after adding new products' },
    ],
  },
  {
    version: 'v40',
    date: '2026-02-05',
    title: 'Stock Deployed & Pending Deployments',
    changes: [
      { type: 'new',  text: 'Stock Deployed view — track units at customer sites with customer, location and cost' },
      { type: 'new',  text: 'Pending deployments — stage a deployment for review before confirming' },
      { type: 'new',  text: 'Confirm / cancel pending deployment workflow' },
      { type: 'new',  text: 'Deployed stock excluded from Stock Holding counts automatically' },
    ],
  },
  {
    version: 'v30',
    date: '2026-01-20',
    title: 'In Transit & Multi-user Auth',
    changes: [
      { type: 'new',  text: 'In Transit tab — register incoming shipments before stock arrives' },
      { type: 'new',  text: 'Receive shipment modal — confirm location and receiver on arrival' },
      { type: 'new',  text: 'Firebase Authentication — role-based access (admin / staff)' },
      { type: 'new',  text: 'Real-time sync via Firestore onSnapshot — all users see live updates' },
      { type: 'new',  text: 'User management — admin can create and manage user accounts' },
    ],
  },
  {
    version: 'v20',
    date: '2026-01-08',
    title: 'Stock In / Out & Movement History',
    changes: [
      { type: 'new',  text: 'Stock In — receive items into stock with supplier, location, PO number and serial numbers' },
      { type: 'new',  text: 'Stock Out — remove items from stock with reason and destination' },
      { type: 'new',  text: 'Movement History — full searchable log of all IN/OUT movements with filters' },
      { type: 'new',  text: 'Serial number lookup — find any serial and see its full movement history' },
      { type: 'new',  text: 'Low stock alerts on dashboard based on per-product thresholds' },
    ],
  },
  {
    version: 'v10',
    date: '2025-12-20',
    title: 'Initial Release',
    changes: [
      { type: 'new',  text: 'AIO Inventory system launched — cloud-based inventory management on GitHub Pages + Firebase' },
      { type: 'new',  text: 'Dashboard with stock summary stats and per-product breakdown' },
      { type: 'new',  text: 'Stock Holding table with product, category, location and quantity' },
      { type: 'new',  text: 'Dark mode support' },
      { type: 'new',  text: 'Firebase Firestore backend — data persists and syncs across sessions' },
    ],
  },
];

// ── Standalone render function — no dependencies on UI IIFE ──────────────
function renderChangelog() {
  var container = document.getElementById('changelog-body');
  if (!container) return;

  if (!CHANGELOG || !CHANGELOG.length) {
    container.innerHTML = '<div class="empty">No release notes available.</div>';
    return;
  }

  function safe(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  var typeLabel = { 'new': 'New', 'improved': 'Improved', 'fixed': 'Fixed' };
  var typeClass  = { 'new': 'cl-new', 'improved': 'cl-improved', 'fixed': 'cl-fixed' };

  var html = '';
  for (var i = 0; i < CHANGELOG.length; i++) {
    var entry = CHANGELOG[i];
    var d = new Date(entry.date + 'T00:00:00');
    var dateStr = d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
    var isLatest = i === 0;

    var changesHtml = '';
    for (var j = 0; j < entry.changes.length; j++) {
      var c = entry.changes[j];
      var badge = typeClass[c.type] || 'cl-new';
      var label = typeLabel[c.type] || c.type;
      changesHtml += '<li class="cl-item">' +
        '<span class="cl-badge ' + badge + '">' + label + '</span>' +
        '<span class="cl-text">' + safe(c.text) + '</span>' +
        '</li>';
    }

    html += '<div class="cl-entry' + (isLatest ? ' cl-entry-latest' : '') + '">' +
      '<div class="cl-entry-header">' +
        '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">' +
          '<span class="cl-version">' + safe(entry.version) + '</span>' +
          (isLatest ? '<span class="cl-latest-badge">Latest</span>' : '') +
          '<span class="cl-entry-title">' + safe(entry.title) + '</span>' +
        '</div>' +
        '<span class="cl-date">' + dateStr + '</span>' +
      '</div>' +
      '<ul class="cl-list">' + changesHtml + '</ul>' +
    '</div>';
  }

  container.innerHTML = html;
}

// Auto-update nav version label
document.addEventListener('DOMContentLoaded', function() {
  var el = document.getElementById('app-version-label');
  if (el && CHANGELOG && CHANGELOG.length) el.textContent = CHANGELOG[0].version;
});
