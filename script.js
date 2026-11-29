/* ==========================================================================
 CDO COMMUTE - script.js
 Sections, in the order the code runs:
  1 Setup & helpers      6 Tab navigation          11 Weather (Open-Meteo)
  2 Response cache       7 Map (Leaflet)           12 Departure scheduler
  3 Editable data        8 Place search (Nominatim) 13 Directory & start-up
  4 Fares tab            9 Nearby stops (Overpass) 14 UI Screen Previews
  5 Local storage       10 Route planner (OSRM)
 ========================================================================== */

/* ============ 1. SETUP & HELPERS ============ */
/* If the map library cannot load (offline), keep the rest of the app working */
if(typeof L==='undefined'){const n=()=>new Proxy(function(){},{get:(t,k)=>k==='then'?undefined:n(),apply:()=>n(),construct:()=>n()});window.L=n();}
/* $('#id') is a short way to call document.querySelector('#id') */
const $=s=>document.querySelector(s);
/* fj = fetch with a timeout (default 9 s). If the service is slow or offline it throws a plain-English error instead of hanging or crashing. */
const fj=async(url,opt={},ms=9000)=>{const c=new AbortController(),t=setTimeout(()=>c.abort(),ms);try{return await fetch(url,{...opt,signal:c.signal})}catch(e){throw new Error(e.name==='AbortError'?'The online service took too long to answer':'Could not reach the online service. Check your internet connection')}finally{clearTimeout(t)}};
/* esc = makes text safe to put inside HTML (stops < > & " from being read as markup) */
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

/* ============ 2. RESPONSE CACHE ============
 Keeps successful answers from Nominatim, Overpass and Open-Meteo for a short time so the same
 request is not sent twice (faster, and friendlier to the free APIs' rate limits).
 Storage: a Map in memory + sessionStorage (survives a refresh, cleared when the tab closes).
 Failed or empty-looking answers are never saved, so an error cannot get "stuck". */
const TTL={search:3600000,reverse:3600000,stops:1800000,weather:600000};   /* how long (ms) an answer is reused */
const CACHE_PREFIX='cdo-cache:',CACHE_MAX=60,memCache=new Map();
const hasItems=d=>Array.isArray(d)&&d.length>0;
/* short sessionStorage key made from the full request text */
const cacheId=k=>{let h=5381;for(let i=0;i<k.length;i++)h=((h<<5)+h+k.charCodeAt(i))|0;return CACHE_PREFIX+(h>>>0).toString(36)};
/* returns the saved answer, or undefined if there is none / it is too old */
function cacheGet(key,maxAge){
 let e=memCache.get(key);
 if(!e){try{const raw=sessionStorage.getItem(cacheId(key));if(raw){const o=JSON.parse(raw);if(o&&o.k===key){e=o;memCache.set(key,e)}}}catch(err){}}
 if(!e)return undefined;
 if(Date.now()-e.t>maxAge){memCache.delete(key);try{sessionStorage.removeItem(cacheId(key))}catch(err){}return undefined}
 return e.d;
}
/* saves an answer; the oldest entry is dropped once there are more than CACHE_MAX */
function cacheSet(key,data){
 const e={k:key,t:Date.now(),d:data};
 memCache.delete(key);memCache.set(key,e);
 if(memCache.size>CACHE_MAX){const oldest=memCache.keys().next().value;memCache.delete(oldest);try{sessionStorage.removeItem(cacheId(oldest))}catch(err){}}
 try{sessionStorage.setItem(cacheId(key),JSON.stringify(e))}catch(err){/* storage full or blocked: the in-memory copy still works */}
}
/* getJSON = fj() + cache + safe JSON reading.
   Returns {ok,status,data}. Timeouts/offline throw the same friendly messages as fj().
   A bad HTTP status returns ok:false (callers keep their own error text). Unreadable JSON throws a friendly error.
   canCache(data) decides whether an answer is good enough to save. */
async function getJSON(url,opt={},ms,ttl,canCache){
 const key=(opt.method||'GET')+' '+url+(opt.body?' '+opt.body:'');
 const hit=cacheGet(key,ttl);
 if(hit!==undefined)return{ok:true,status:200,data:hit,cached:true};
 const r=await fj(url,opt,ms);
 if(!r.ok)return{ok:false,status:r.status};
 let data;try{data=await r.json()}catch(e){throw new Error('The online service sent an answer the app could not read')}
 if(!canCache||canCache(data))cacheSet(key,data);
 return{ok:true,status:r.status,data};
}

/* ============ 3. EDITABLE DATA (routes, landmarks, transport modes, assumptions) ============ */
/* ===== DATA YOU CAN EDIT =====
 ROUTES: add VERIFIED routes only. Example:
 {mode:'jeep',code:'(route code)',from:'Carmen',to:'Divisoria',via:'...',source:'CTTMO route plan, year',fare:'₱..'} */
/* status:'community' = taken from a public aggregator, NOT an official CTTMO/LTFRB document. Replace with official data when you have it. kw = lowercase place words used to match your start/destination. */
const SRC_LP='Cagayan de Oro City Local Public Transport Route Plan (official site: sites.google.com/view/cdo-routes-lptrp; City Ordinance No. 14337-2022)';
/* RT rows: [route name, starts at, ends at, approx round-trip km (inbound + outbound as listed), main roads, optional 'n' = marked Not Yet Operational on the plan site] */
const RT=[["Baikingon", "Centro Baikingon", "Carmen Public Market", 26.3, "Baikingon Rd – Bulao steel bridge – Macapagal Rd – C. Diel St – Max Suniel St"], ["Balulang (R1)", "Centro Balulang", "Carmen Public Market", 11.9, "Balulang Rd – M. Velez St – Masterson Ave – C. Diel St – Max Suniel St"], ["Balulang (R2)", "Villa Verde Subd.", "Cogon Public Market", 15.5, "Balulang Rd – Masterson Ave – Kagay-an Bridge – Rodelsa Circle – Corrales Ave – Yacapin St"], ["Balulang (R3)", "Xavier Heights Subd.", "Cogon Public Market", 15.9, "Masterson Ave – Kagay-an Bridge – Rodelsa Circle – Corrales Ave – JR Borja St"], ["Bayabas (R1)", "Brgy. Bayabas", "Cogon Public Market", 12.7, "Bayabas Rd – San Pedro St – RN Pelaez Blvd – Marcos Bridge – Corrales Ave"], ["Bayabas (R2)", "Brgy. Bayabas", "Carmen Public Market", 14.3, "San Pedro St – RN Pelaez Blvd – PN Roa Ave – Villarin St – C. Diel St – Vamenta Blvd"], ["Bayabas (R3)", "Brgy. Bayabas", "Carmen Public Market", 12.9, "RN Pelaez Blvd – Vamenta Blvd – Masterson Ave – C. Diel St – Max Suniel St"], ["Bayabas (R4)", "Brgy. Bayabas", "Carmen Public Market", 17.8, "Coastal Road – Westbound Terminal – Saarenas Ave – CM Recto Ave – PN Roa Ave – Vamenta Blvd"], ["Bayabas (R5)", "Brgy. Bayabas", "Agora Market City and Terminal", 13.6, "RN Pelaez Blvd – Carmen Market – JR Borja Bridge – Cogon Market – Limketkai Center – Valenzuela Ave"], ["Bonbon (R1)", "Brgy. Bonbon", "Cogon Public Market", 11.5, "Bonbon Rd – RN Pelaez Blvd – Marcos Bridge – Corrales Ave – Hayes St"], ["Bonbon (R2)", "Brgy. Bonbon", "Carmen Public Market", 13.2, "Bonbon–Pasil Rd – The Baptist St – RN Pelaez Blvd – Vamenta Blvd – Masterson Ave – C. Diel St"], ["Bonbon (R3)", "Brgy. Bonbon", "Agora Market City and Terminal", 13.9, "RN Pelaez Blvd – Carmen Market – Kagay-an Bridge – Rodelsa Circle – Cogon Market – Limketkai Center"], ["Bonbon (R4)", "Brgy. Bonbon", "Carmen Public Market", 25.1, "Bonbon–Pasil Rd – RN Pelaez Blvd – CM Recto Ave – Westbound Terminal – PN Roa St – Vamenta Blvd"], ["Bulua (R1)", "Westbound Terminal and Public Market", "Agora Market City and Terminal", 17.8, "Saarenas Ave – CM Recto Ave – Bulua – Marcos Bridge – Limketkai Center – Valenzuela Ave"], ["Bulua (R2)", "Bulua LTO", "Agora Market City and Terminal", 16.9, "CM Recto Ave – PN Roa Ave – RN Pelaez Blvd – Marcos Bridge – Limketkai Center"], ["Bulua (R3)", "Westbound Terminal and Public Market", "Carmen Public Market", 13.3, "Saarenas Ave – CM Recto Ave – PN Roa Ave – Vamenta Blvd – Villarin St – Max Suniel St"], ["Bulua (R4)", "Westbound Terminal and Public Market", "Cogon Public Market", 15.2, "Coastal Road – San Pedro St – Kauswagan/Puntod Bridge – J. Pacana St – Yacapin St – JR Borja St"], ["Bulua (R5)", "Westbound Terminal and Public Market", "Divisoria Park", 15.6, "Saarenas Ave – CM Recto Ave – Marcos Bridge – Capistrano St – Corrales Ave"], ["Bulua (R6)", "Westbound Terminal and Public Market", "Carmen Public Market", 26.5, "CM Recto Ave – Macapagal Drive – C. Diel St – Villarin St – Max Suniel St"], ["Bulua (R7)", "Terry Hills Subd.", "Divisoria Park", 11.4, "Apovel Subd. – PN Roa St – Vamenta Blvd – Ysalina Bridge – Gaerlan St – Rizal St"], ["Canitoan (R1)", "Canitoan High School", "Cogon Public Market", 16.9, "Canitoan Rd – Macapagal Rd – C. Diel St – Masterson Ave – Kagay-an Bridge – Nazareth streets"], ["Canitoan (R2)", "Calaanan (Relocation)", "Cogon Public Market", 18.5, "Calaanan Rd – Macapagal Rd – Masterson Ave – Kagay-an Bridge – Nazareth streets"], ["Carmen (R1)", "Silver Creek Subd.", "Cogon Public Market", 12.5, "C. Diel St – Masterson Ave – Kagay-an Bridge – Rodelsa Circle – Corrales Ave"], ["Carmen (R2)", "San Agustin Valley", "Cogon Public Market", 17.2, "Macapagal Rd – Masterson Ave – Vamenta Blvd – JR Borja Bridge – Ysalina Bridge"], ["Carmen (R3)", "Pueblo de Oro (Xavier Estates Gate 3)", "Carmen Public Market", 12.9, "Masterson Ave – Vamenta Blvd – PN Roa St – Villarin St – Max Suniel St"], ["Carmen (R4)", "Pueblo de Oro (Xavier Estates Gate 3)", "Agora Market City and Terminal", 17.8, "Masterson Ave – Kagay-an Bridge – Rodelsa Circle – Corrales Ave – CM Recto Ave – Valenzuela Ave"], ["Carmen (R5)", "Carmen Public Market", "Agora Market City and Terminal", 11.5, "Villarin St – Ysalina Bridge – Corrales Ave – Cogon Market – Limketkai Drive – Valenzuela Ave"], ["Carmen (R6)", "Carmen Zone 10", "Cogon Public Market", 10.1, "Zone 10 Rd – C. Diel St – Masterson Ave – Kagay-an Bridge – Corrales Ave"], ["Dansolihon (R1)", "Brgy. Dansolihon", "Carmen Public Market", 69.0, "Note: the official page repeats the Carmen (R6) street list for this route, so confirm the path before riding"], ["Dansolihon (R2)", "Uguiaban / Brgy. Dansolihon", "Carmen Public Market", 55.0, "CdeO–Airport–Bukidnon Rd – Masterson Ave – Macapagal Drive – SM Bypass Rd – C. Diel St"], ["Iponan (R1)", "Bulao, Iponan", "Carmen Public Market", 27.1, "Centro Iponan Rd – CM Recto Ave – Westbound Terminal – PN Roa Ave – Vamenta Blvd – Villarin St"], ["Iponan (R3)", "Kinasanghan, Iponan", "Limketkai Center (via Agora Terminal)", 22.0, "CM Recto Ave – Coastal Road – Westbound Terminal – Kauswagan/Puntod Bridge – Agora Terminal"], ["Iponan (R4)", "Kisanlu / Regency Subd.", "Gaisano City", 20.0, "Regency Rd – CM Recto Ave – Marcos Bridge – Capistrano St – Corrales Ave"], ["Iponan (R5)", "Bulao, Iponan", "Cogon Public Market", 25.5, "Jabulin St – Saarenas St – CM Recto Ave – Marcos Bridge – Capistrano St – Corrales St"], ["Kauswagan (R1)", "NHA Health Center, Kauswagan", "Agora Market City and Terminal", 10.4, "Saint Michael St – F. Pacana St – CM Recto Ave – Marcos Bridge – Valenzuela Ave"], ["Kauswagan (R2)", "NHA Health Center, Kauswagan", "Carmen Public Market", 11.1, "Saint Michael St – Eagle St – RN Pelaez Blvd – Vamenta Blvd – C. Diel St"], ["Kauswagan (R3)", "Kauswagan Pasil Rd", "Carmen Public Market", 21.4, "San Pedro St – CM Recto Ave – Westbound Terminal – PN Roa Ave – Vamenta Blvd"], ["Kauswagan (R4)", "Kauswagan Brgy. Hall (Eagle St.)", "Agora Market City and Terminal", 20.0, "F. Pacana St – CM Recto Ave – Marcos Bridge – Corrales Ave – Limketkai Center", "n"], ["Lumbia (R1)", "Centro Lumbia", "Cogon Public Market", 29.7, "Lumbia Diversion Palalan Rd – Masterson Ave – Kagay-an Bridge – Rodelsa Circle – Corrales Ave"], ["Lumbia (R2)", "Centro Lumbia", "Carmen Public Market", 30.3, "F. Delima St – Masterson Ave – Macapagal Drive – SM Bypass Rd – C. Diel St"], ["Lumbia (R3)", "Gran Europa", "Carmen Public Market", 20.0, "Masterson Ave – Vamenta Blvd – PN Roa St – Villarin St – Max Suniel St"], ["Lumbia (R4)", "Gran Europa", "Cogon Public Market (via Taguanao)", 26.3, "South Diversion Rd (Taguanao) – Tibasak Rd – P. Chavez St – Tomas Saco St – Corrales Ave"], ["Pagalungan", "Brgy. Pagalungan", "Carmen Public Market", 41.0, "Pagalungan Rd – F. Delima St – Masterson Ave – Macapagal Drive – SM Bypass Rd", "n"], ["Pagatpat (R1)", "Pagatpat Centro", "Westbound Terminal and Public Market", 21.3, "Pagatpat Rd – Canitoan Rd – Macapagal Drive – CM Recto Ave – Saarenas Ave"], ["Pagatpat (R2)", "Centro Pagatpat", "Carmen Public Market", 22.5, "Pagatpat Rd – Canitoan Rd – Macapagal Drive – C. Diel St – Max Suniel St"], ["Pagatpat (R3)", "Pamalihi", "Carmen Public Market", 24.2, "Pamalihi Rd – Pagatpat Rd – Canitoan Rd – Macapagal Drive – C. Diel St – Max Suniel St"], ["Patag", "Camp Evangelista", "Divisoria Park", 7.5, "Cadre Rd – PN Roa St – RN Pelaez Blvd – Marcos Bridge – Rizal St"], ["Pigsag-an", "Centro Pigsag-an", "Carmen Public Market", 72.6, "Tuburan Rd – Taglimao Rd – Pagalungan Rd – Masterson Ave – SM Bypass Rd", "n"], ["San Simon", "Centro San Simon", "Carmen Public Market", 31.9, "Pagatpat Rd – Canitoan Rd – Macapagal Rd – C. Diel St – Max Suniel St"], ["Taglimao", "Centro Taglimao", "Carmen Public Market", 54.0, "Taglimao Rd – Pagalungan Rd – Masterson Ave – SM Bypass Rd", "n"], ["Tuburan", "Centro Tuburan", "Carmen Public Market", 62.1, "Taglimao Rd – Pagalungan Rd – Masterson Ave – SM Bypass Rd – C. Diel St"], ["Tagpangi", "Centro Tagpangi", "Carmen Public Market", 52.0, "Pagalungan Rd – F. Delima St – Masterson Ave – SM Bypass Rd – C. Diel St"], ["Tignapoloan", "Tignapoloan / Besigan", "Carmen Public Market", 69.0, "Tignapoloan Rd – Masterson Ave – Macapagal Drive – SM Bypass Rd", "n"], ["Tumpagon", "Centro Tumpagon", "Carmen Public Market", 83.3, "Pigsag-an Rd – Tuburan Rd – Taglimao Rd – Pagalungan Rd – Masterson Ave"], ["Balubal (R1)", "Centro Balubal", "Puerto Public Market", 17.6, "Sayre Highway – Puerto Public Market Rd – CM Recto Ave – Balubal–Agusan Rd"], ["Balubal (R2)", "Centro Balubal", "Puerto Public Market", 17.6, "Balubal–Agusan Rd – CM Recto Ave – Sayre Highway"], ["Bugo (R1)", "Villa Trinitas Subd., Bugo", "Agora Market City and Terminal", 31.0, "Cabilogan Sr. St – CM Recto Ave – Valenzuela Ave – J. Pacana St"], ["Bugo (R2)", "Villa Trinitas Subd., Bugo", "Cogon Public Market", 32.0, "CM Recto Ave – JR Borja Ave – Osmeña St – Yacapin St"], ["Cugman", "Centro Cugman", "Cogon Public Market", 17.0, "CM Recto Ave – A. Velez St – Capistrano St – Corrales Ave – JR Borja St"], ["FS Catanico", "Brgy. FS Catanico", "Agora Market City and Terminal", 20.2, "FS Catanico Rd – Cugman Zone 2 Rd – CM Recto Ave – J. Pacana St – Gaabucayan St"], ["Gusa (R1)", "Gusa Brgy. Hall", "Puerto Public Market", 18.0, "Gusa Old Rd – Coastal Road – CM Recto Ave – Sayre Highway"], ["Gusa (R2)", "Gusa Old Rd", "Divisoria Park", 10.9, "Coastal Road – JR Borja Ave – Cogon Market – Rizal St – T. Chaves St"], ["Indahag (R1)", "Centro Indahag", "Cogon Public Market", 15.3, "Camaman-an/Indahag Rd – Hayes St – Roxas St"], ["Indahag (R2)", "Centro Indahag", "Cogon Public Market", 15.7, "Indahag/Macasandig Rd – Mandumol Rd – Fernhill St – Tomas Saco St – Corrales Ave – Hayes St"], ["Indahag (R3)", "Centro Taguanao", "Cogon Public Market", 16.8, "South Diversion Rd – Buena Oro Rd – Mandumol Rd – Tomas Saco St – Corrales Ave"], ["Camaman-an (R3)", "Sitio Macapaya", "Cogon Public Market", 11.2, "Sitio Macapaya Rd – Hayes St – Camaman-an Rd – JR Borja Ave"], ["Lapasan (R1)", "Agora Market City and Terminal", "Carmen Public Market", 16.7, "Valenzuela Ave – CM Recto Ave – Marcos Bridge – RN Pelaez Blvd – Vamenta Blvd – Max Suniel St"], ["Lapasan (R2)", "Agora Market City and Terminal", "Cogon Public Market", 8.0, "Gaabucayan St – CM Recto Ave – A. Velez St – Capistrano St – JR Borja Ave"], ["Lapasan (R3)", "Agora Market City and Terminal", "Cogon Public Market", 9.2, "Valenzuela Ave – CM Recto Ave – Yacapin St – Rizal St – Limketkai Center"], ["Macabalan (R1)", "Centro Macabalan", "Cogon Public Market", 11.0, "J. Pacana St – Agora Terminal – Limketkai Center – J. Ramonal St – V. Roa St"], ["Macabalan (R2)", "Centro Macabalan", "Westbound Terminal and Public Market", 13.2, "J. Pacana St – Kauswagan/Puntod Bridge – San Pedro St – Coastal Road"], ["Macabalan (R3)", "Centro Macabalan", "Cogon Public Market", 10.6, "J. Pacana St – Corrales Ave – Rizal St – T. Chaves St – JR Borja Ave"], ["Macabalan (R4)", "Centro Macabalan", "Cogon Public Market", 10.9, "J. Pacana St – A. Velez St – Rizal St – Corrales Ave – Osmeña St"], ["Macabalan (R5)", "Centro Macabalan", "Carmen Public Market", 12.5, "J. Pacana St – Marcos Bridge – RN Pelaez Blvd – Vamenta Blvd – Max Suniel St"], ["Macasandig", "Centro Buena Oro", "Cogon Public Market", 8.6, "Mandumol Rd – P. Chavez St – Fernhill St – Tomas Saco St – Hayes St – Yacapin St"], ["Puerto (R1)", "Puerto Public Market", "Agora Market City and Terminal", 26.0, "Sayre Highway – CM Recto Ave – Corrales Extn – Gaabucayan St"]];
const SKIP=['public','market','terminal','centro','city','park','road','subd','westbound','and','the','via','brgy','hall','sitio','center'];
/* ROUTES = turns each RT row into an object and adds 'kw' (keywords from the names) that the planner uses to match places to routes */
const ROUTES=RT.map(([code,from,to,km,via,st])=>({mode:'jeep',code,from,to,km,via,status:st==='n'?'notyet':'official',source:SRC_LP,
 kw:[...new Set((code+' '+from+' '+to).toLowerCase().replace(/\(.*?\)/g,' ').replace(/[^a-z\- ]/g,' ').split(/\s+/).filter(w=>w.length>3&&!SKIP.includes(w)))]}));
/* Jeepney fare reference seen on the same page: effective Oct 2023, traditional ₱13 minimum + ₱1.80/km after 4 km; modern ₱15 minimum + ₱2.20/km after 4 km. Check LTFRB Region 10 for current rates. */
/* Approximate landmark coordinates (for quick search only). Drag the pin to correct. */
const PL={"USTP (CDO campus)":[8.4857,124.6564],"Downtown / Divisoria":[8.4822,124.6472],"Agora":[8.4958,124.6447],"Carmen":[8.4900,124.6280],"Bulua":[8.4780,124.6140],"Canitoan":[8.4560,124.5900],"Iponan":[8.4750,124.6000],"Lapasan":[8.4950,124.6570],"Macasandig":[8.4660,124.6590],"Camaman-an":[8.4720,124.6620],"Consolacion":[8.4350,124.6450]};
/* MODES = the content of the cards in the Directory tab: [icon, name, description, ...tags] */
const MODES=[
["🚌","Traditional jeepney","Fixed-route shared vehicle.",["Routes: official LPTRP list (see below)","ok"],["Fare: news-reported, not an official document","warn"],["Service: LPTRP was paused in June 2025 and is applied in parts, so check the route sign","warn"]],
["🛺","Motorela","Three-wheeler for shorter local trips; allowed areas vary.",["Routes: local, not listed in the LPTRP site","warn"],["Fare: city ordinance, older source","warn"],["Service: where allowed, not verified","warn"]],
["🚍","City bus","Larger vehicle on city corridors, where service exists.",["Routes: not listed in the LPTRP site","warn"],["Fare: reported LTFRB rates","warn"],["Service: LTFRB-10 sent buses to cover the June 2025 jeepney strike","warn"]],
["🚌","Provincial bus","Intercity buses; terminals handle departures.",["Rule: must end at Agora Terminal (east) or Westbound Terminal, Bulua (west) since Jul 28, 2026","ok"],["Fare: reported LTFRB rates","warn"],["Service: city-center entry is restricted","ok"]],
["🚐","Modern jeepney","Newer-model jeepneys under the route plan, where implemented.",["Routes: use LPTRP routes","ok"],["Fare: reported modern-jeepney rate","warn"],["Service: about 20% of LPTRP routes had modern units in Oct 2023","warn"]],
["🚐","Minibus","Smaller bus or van-type service, where available.",["Routes: not verified","warn"],["Fare: not verified","warn"],["Service: unknown","warn"]],
["🏍️","Motorcycle ride-hailing","Move It and others, only where operating and permitted.",["Routes: app-based, no fixed route","ok"],["Fare: no CDO rate found; use the app price","warn"],["Service: check the app","warn"]],
["📱","Other ride-hailing","Check each app for current service in CDO.",["Routes: app-based, no fixed route","ok"],["Fare: base fares reported; trip fare not verified","warn"],["Service: check the app","warn"]],
["🚕","Taxi","Metered or negotiated; confirm the fare first.",["Routes: any, door to door","ok"],["Fare: 2022 rate, may have changed","warn"],["Service: unknown","warn"]],
["🛵","Tricycle","Only where local rules permit.",["Routes: not verified","warn"],["Fare: no rate found","warn"],["Service: depends on local rules","warn"]],
["🚗","Private vehicle","Includes carpooling; fuel and parking not estimated.",["Routes: any road","ok"],["Fare: none","ok"],["Service: your own","ok"]],
["🚶","Walking","Best for short trips and first or last legs.",["Routes: any","ok"],["Fare: free","ok"],["Service: always","ok"]]];
/* Jeepney, bus and taxi fares match the Fares tab (news-sourced; taxi is a 2022 figure). Motorela and ride-hailing values and all speeds/waits are PLACEHOLDERS. sp=km/h, free=km before per-km fare */
const CFG={walk:{n:"Walking",i:"🚶",sp:5,base:0,pk:0,free:0,wait:0},jeep:{n:"Jeepney",i:"🚌",sp:15,base:14,pk:2,free:4,wait:6},motorela:{n:"Motorela",i:"🛺",sp:15,base:12,pk:2,free:4,wait:5},bus:{n:"Bus",i:"🚍",sp:20,base:12,pk:2.2,free:5,wait:10},minibus:{n:"Minibus",i:"🚐",sp:20,base:12,pk:2.2,free:5,wait:10},moto:{n:"Motorcycle ride-hailing",i:"🏍️",sp:25,base:50,pk:10,free:0,wait:5},taxi:{n:"Taxi",i:"🚕",sp:22,base:45,pk:13.5,free:0,wait:8},tricycle:{n:"Tricycle",i:"🛵",sp:15,base:20,pk:6,free:2,wait:5},tnvs:{n:"Ride-hailing car",i:"📱",sp:22,base:65,pk:12,free:0,wait:8},car:{n:"Private vehicle (fuel estimate)",i:"🚗",sp:22,base:0,pk:8,free:0,wait:0}};


/* ============ 4. FARES TAB ============ */
/* ===== FARE DATABASE =====
 status: 'news' = reported by a news/community page; 'outdated' = older than 2026, confirm; 'missing' = no rate found.
 base = fare for the first baseKm km; perKm = each additional km. Edit or add rows when you get official LTFRB-10 or CTTMO figures. */
const FARES=[
{mode:'🚌 Traditional jeepney',scope:'Nationwide LTFRB matrix (applies to CDO jeepneys)',base:14,baseKm:4,perKm:2,eff:'March 19, 2026',status:'news',
 note:'Previous rate: ₱13 + ₱1.80/km. A Top Gear article dated Sept 28, 2026 lists the same figures as taking effect that day, so confirm the effective date.',
 src:'metrocdodev.com/2026/03/17/new-fare-guide-puj-rate-adjustments-effective-march-19-2026 ; baguiocityguide.com/ltfrb-approves-jeepney-fare-increase-starting-march-19-2026 ; topgear.com.ph (Sept 28, 2026)'},
{mode:'🚐 Modern jeepney',scope:'Nationwide LTFRB matrix',base:17,baseKm:4,perKm:2.4,eff:'March 19, 2026',status:'news',
 note:'Previous rate: ₱15 + ₱2.20/km.',
 src:'metrocdodev.com/2026/03/17/new-fare-guide-puj-rate-adjustments-effective-march-19-2026 ; topgear.com.ph (Sept 28, 2026)'},
{mode:'🚍 Provincial bus, ordinary',scope:'Provincial buses (LTFRB). Not confirmed for CDO city routes',base:12,baseKm:5,perKm:2.2,eff:'Sept 28, 2026',status:'news',
 note:'Previous rate: ₱11 + ₱1.90/km.',src:'topgear.com.ph/news/industry-news/dotr-fare-hike-september-28-2026-a6941-20260928'},
{mode:'🚍 Provincial bus, air-con',scope:'Provincial buses (LTFRB)',perKm:2.45,eff:'Sept 28, 2026',status:'news',
 note:'Only a per-km rate was reported, so the calculated fare is distance × rate and may differ from the real minimum fare.',src:'topgear.com.ph (Sept 28, 2026)'},
{mode:'🚍 Provincial bus, deluxe',scope:'Provincial buses (LTFRB)',perKm:2.6,eff:'Sept 28, 2026',status:'news',note:'Per-km rate only.',src:'topgear.com.ph (Sept 28, 2026)'},
{mode:'🚍 Provincial bus, super deluxe',scope:'Provincial buses (LTFRB)',perKm:2.7,eff:'Sept 28, 2026',status:'news',note:'Per-km rate only.',src:'topgear.com.ph (Sept 28, 2026)'},
{mode:'🚍 Provincial bus, luxury',scope:'Provincial buses (LTFRB)',perKm:3.35,eff:'Sept 28, 2026',status:'news',note:'Per-km rate only.',src:'topgear.com.ph (Sept 28, 2026)'},
{mode:'🚕 Taxi',scope:'Region 10 / Cagayan de Oro',base:45,baseKm:0,perKm:13.5,eff:'October 3, 2022',status:'outdated',
 note:'A 2022 report gave ₱40 flag-down, ₱13.50/km and ₱2/min, then a ₱5 flag-down increase with no new figure stated. The ₱45 here is calculated (40 + 5), and waiting time is not included. Taxi rates may have changed since; confirm with the meter and the LTFRB.',
 src:'alpha.pna.gov.ph/articles/1184349 (published Sept 22, 2022)'},
{mode:'🛺 Motorela',scope:'Cagayan de Oro City ordinance (set by the city, tied to pump price)',tiers:[['₱65.01–₱75 per liter','₱10'],['₱75.01–₱85 per liter','₱12'],['₱85.01–₱95 per liter','₱13'],['₱95.01–₱105 per liter','₱14 (maximum)']],eff:'Date not shown on the page',status:'outdated',
 note:'Regular fare per ride by local gasoline price, under City Ordinance No. 13431-2018 as amended. The same page gives a 20% discount for seniors, students and PWDs. Check the latest city ordinance.',
 src:'newsinfo.inquirer.net/?p=2200727'},
{mode:'📱 TNVS (ride-hailing cars)',scope:'Region not stated in the source, so unverified for CDO',est:'tnvs',tiers:[['Hatchback base fare','₱55'],['Sedan base fare','₱65'],['AUV base fare','₱75'],['Premium base fare','₱165'],['Pickup fare','₱15 per km']],eff:'Sept 28, 2026',status:'news',
 note:'The article gives base-fare increases only. Per-km and per-minute rates were not stated, so the trip fare below is only an estimate from editable assumptions. Use the app price.',src:'topgear.com.ph (Sept 28, 2026)'},
{mode:'🏍️ Motorcycle ride-hailing (Move It and others)',scope:'Cagayan de Oro',est:'moto',status:'missing',
 note:'No Cagayan de Oro rate was found. Use the price quoted in the app before you book.',src:'none found'},
{mode:'🚐 Minibus',scope:'Cagayan de Oro',est:'minibus',status:'missing',note:'No Cagayan de Oro minibus fare was found. The planner uses a placeholder equal to the city bus; check the fare posted in the vehicle.',src:'none found'},
{mode:'🛵 Tricycle',scope:'Cagayan de Oro',est:'tricycle',status:'missing',note:'No rate found. Local rules and fares vary; ask the driver or check the city ordinance.',src:'none found'},
{mode:'🚶 Walking',scope:'—',base:0,baseKm:0,perKm:0,status:'free',note:'Free.',src:'—'},
{mode:'🚗 Private vehicle (fuel estimate)',scope:'—',est:'car',status:'missing',note:'Rough fuel cost from an editable placeholder per km. Parking and tolls are not included.',src:'—'}
];
/* peso(n) = formats a number as a peso amount, e.g. 14 -> ₱14, 12.5 -> ₱12.50 */
const peso=n=>'₱'+(Math.round(n*100)/100).toFixed(Math.abs(n%1)<.005?0:2);
/* fareFor = fare for distance d km: base fare covers the first baseKm km, then perKm for every extra km. Returns null if no rate exists */
function fareFor(f,d){if(f.base!=null)return f.base+Math.max(0,d-(f.baseKm||0))*(f.perKm||0);if(f.perKm!=null)return d*f.perKm;return null}
/* renderFares = redraws the fare cards using the distance and discount typed in the Fares tab */
function renderFares(){
 const d=Math.min(2000,Math.max(0,parseFloat($('#fd').value)||0)),disc=parseFloat($('#fdisc').value)||0;
 $('#fares').innerHTML=FARES.map(f=>{
  const tag=f.status==='news'?'<span class="tag">Reported · confirm</span>':f.status==='outdated'?'<span class="tag">Older rate · may have changed</span>':(f.status==='free'?'<span class="tag ok">Free</span>':f.est?'<span class="tag">No official rate · estimate</span>':'<span class="tag">No rate found</span>');
  let rate='';
  if(f.base!=null)rate=`${peso(f.base)} for the first ${f.baseKm||0} km, then ${peso(f.perKm)} per km`;
  else if(f.perKm!=null)rate=`${peso(f.perKm)} per km`;
  if(f.tiers)rate='<table>'+f.tiers.map(t=>`<tr><td>${esc(t[0])}</td><td><b>${esc(t[1])}</b></td></tr>`).join('')+'</table>';
  let c=fareFor(f,d),isEst=false;if(c==null&&f.est&&CFG[f.est]){c=fare(f.est,d);isEst=true}
  const calc=c!=null?`<div class="big" style="font-size:1.4rem">~${peso(c*(1-disc))}</div><small>for ${d} km${disc?' after 20% discount':''}${isEst?' · estimate from editable assumptions, not an official rate':f.base==null?' (distance × per-km rate)':''}</small><br>`:'';
  return `<div class="card"><h3>${f.mode}</h3>${tag}<br><small>${esc(f.scope||'')}</small><br>${rate?rate+'<br>':''}${calc}${f.eff?`<small>Effective: ${esc(f.eff)}</small><br>`:''}<small>${esc(f.note||'')}</small><br><small style="color:var(--m)">Source: ${esc(f.src||'')}</small></div>`}).join('');
}
$('#fd').oninput=renderFares;$('#fdisc').onchange=renderFares;

/* ============ 5. LOCAL STORAGE ============ */
/* ===== storage (safe) ===== */
/* ls = tiny helper to read/write short text lists in localStorage; it never crashes if storage is blocked (max 50 items) */
const ls={get(k){try{const v=JSON.parse(localStorage.getItem(k));return Array.isArray(v)?v.filter(x=>typeof x==='string').slice(0,50):[]}catch(e){return[]}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v.slice(0,50)))}catch(e){}}};
/* ============ 6. TAB NAVIGATION ============ */
/* ===== nav ===== */
/* Bottom menu: shows the chosen section, hides the others, and refreshes the map / weather / saved lists when needed */
$('#nav').onclick=e=>{const b=e.target.closest('button');if(!b)return;document.querySelectorAll('section,nav button').forEach(x=>x.classList.remove('on'));b.classList.add('on');$('#'+b.dataset.s).classList.add('on');if(b.dataset.s==='map-s')setTimeout(()=>{map.invalidateSize();if(pos&&!fpEl().classList.contains('routing')){pendingLabel=lastLabel;map.setView([pos.lat,pos.lng],map.getZoom(),{animate:false})}},50);if(b.dataset.s==='wx-s')weather();if(b.dataset.s==='sav-s')lists()};

/* ============ 7. MAP (Leaflet + fixed centre pin) ============ */
/* ===== map (delivery-app style: fixed centre pin, drag the map to set the start point) ===== */
const map=L.map('map',{zoomControl:false}).setView([8.4542,124.6319],13);
L.control.zoom({position:'bottomright'}).addTo(map);
/* BASES = the three map styles (Street, Satellite, Classic) and where their tiles come from */
const BASES={street:{n:'Street',i:'🗺️',u:'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',a:'Tiles © Esri'},
 sat:{n:'Satellite',i:'🛰️',u:'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',a:'Tiles © Esri, Maxar, Earthstar Geographics'},
 carto:{n:'Classic',i:'🧭',u:'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png',a:'© OpenStreetMap contributors © CARTO',s:'abcd'}};
const ORDER=['street','sat','carto'];let baseKey=ORDER.includes(ls.get('mapstyle')[0])?ls.get('mapstyle')[0]:'street',tiles=null,tileErr=0;
/* setBase = switches the map style; if 8 tiles fail to load it falls back to the Classic style automatically */
function setBase(k,keep){baseKey=k;if(tiles)map.removeLayer(tiles);tileErr=0;const b=BASES[k];
 tiles=L.tileLayer(b.u,{maxZoom:19,attribution:b.a,subdomains:b.s||'abc',referrerPolicy:'strict-origin-when-cross-origin'}).addTo(map);
 tiles.on('tileerror',()=>{if(++tileErr===8&&k!=='carto')setBase('carto',true)});
 $('#lyr').textContent=b.i+' '+b.n;if(!keep)ls.set('mapstyle',[k])}
$('#lyr').onclick=()=>setBase(ORDER[(ORDER.indexOf(baseKey)+1)%ORDER.length]);
setBase(baseKey,true);
map.setMinZoom(10);
/* Map state: pos = current pin position, pendingLabel/lastLabel = address text, revT/revSeq = delay + order guard for address lookups */
let pos=null,manual=false,pendingLabel=null,lastLabel='',revT=null,revSeq=0,stopLayer=L.layerGroup().addTo(map),routeLine=null;
const fpEl=()=>document.querySelector('.fp');
/* showInfo = writes the address and coordinates under the map and in the pin's bubble */
function showInfo(label,lat,lng,acc){
 lastLabel=label;
 $('#gpsinfo').innerHTML=`<b>${esc(label)}</b><br><small>${lat.toFixed(5)}, ${lng.toFixed(5)}`+(acc?` · GPS accuracy about ${Math.round(acc)} m`+(acc>100?' ':''):'')+'</small>';
 const t=String(label||'Pickup point');$('#fpbub').textContent=t.length>30?t.slice(0,29)+'…':t;
}
/* setPin = moves the map so the centre pin sits on a chosen place */
function setPin(lat,lng,acc,label){
 pos={lat,lng};
 showInfo(label||'Pickup point',lat,lng,acc);
 const c=map.getCenter();
 if(hav(c.lat,c.lng,lat,lng)>0.003){pendingLabel=label||'Pickup point';map.setView([lat,lng],Math.max(map.getZoom(),16))}
}
/* reverse = turns the pin's coordinates into an address (Nominatim). Answers are cached; on any problem the label stays 'Pinned location' */
async function reverse(lat,lng){
 const my=++revSeq;let label='Pinned location';
 try{const r=await getJSON(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&lat=${lat}&lon=${lng}`,{headers:{Accept:'application/json'}},7000,TTL.reverse,d=>d&&d.display_name);
  if(r.ok){const j=r.data;const t=(j.display_name||'').split(',').slice(0,3).join(',').trim();if(t)label=t}}catch(e){}
 if(my!==revSeq)return;showInfo(label,lat,lng);
}
/* Map events: the pin lifts while moving; when the map stops, the pin position is saved and its address is looked up after 0.5 s */
map.on('movestart',()=>$('#fppin').classList.add('moving'));
map.on('dragstart',()=>{manual=true;pendingLabel=null});
map.on('moveend',()=>{
 $('#fppin').classList.remove('moving');
 if(!$('#map-s').classList.contains('on')||fpEl().classList.contains('routing')){pendingLabel=null;return}
 const c=map.getCenter();pos={lat:c.lat,lng:c.lng};
 if(pendingLabel){pendingLabel=null;return}
 showInfo('Finding address…',c.lat,c.lng);clearTimeout(revT);revT=setTimeout(()=>reverse(c.lat,c.lng),500);
});
map.on('click',e=>{manual=true;pendingLabel=null;map.panTo(e.latlng)});

/* ============ 8. PLACE SEARCH (Nominatim) ============ */
/* ===== geocoding (Nominatim; user-triggered only, 1 request per click) ===== */
/* geocode = searches Nominatim for a place name inside the CDO area and returns up to 5 {n: name, lat, lng}. Results are cached */
async function geocode(q){
 const base='https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=ph&viewbox=124.45,8.60,124.80,8.35&q=';
 let r=await getJSON(base+encodeURIComponent(q),{headers:{Accept:'application/json'}},undefined,TTL.search,hasItems);if(!r.ok)throw new Error('Place search service error '+r.status);
 let j=r.data;
 if(!j.length&&/,\s*cagayan de oro$/i.test(q)){r=await getJSON(base+encodeURIComponent(q.replace(/,\s*cagayan de oro$/i,''))+'&bounded=1',{headers:{Accept:'application/json'}},undefined,TTL.search,hasItems);if(r.ok)j=r.data}
 return (Array.isArray(j)?j:[]).map(x=>({n:String(x.display_name||'').slice(0,200),lat:+x.lat,lng:+x.lon})).filter(x=>x.n&&Number.isFinite(x.lat)&&Number.isFinite(x.lng));
}
/* recent = remembers the last 8 searches for the Saved tab */
function recent(q){const r=ls.get('rec').filter(x=>x!==q);r.unshift(q);ls.set('rec',r.slice(0,8))}
let searching=false;
/* doSearch = runs the map search box: looks up the text, adds a matching landmark from PL if any, and lists clickable results */
async function doSearch(){
 const q=$('#q').value.trim();if(!q||searching)return;searching=true;$('#qb').disabled=true;const k=Object.keys(PL).find(x=>x.toLowerCase().includes(q.toLowerCase()));
 $('#mapsp').classList.add('on');$('#qr').innerHTML='';recent(q);
 try{let res=(await geocode(q+(/cagayan|cdo/i.test(q)?'':', Cagayan de Oro')));
  if(k)res.unshift({n:k+' (approximate landmark)',lat:PL[k][0],lng:PL[k][1]});
  $('#qr').innerHTML=res.length?'':'<li>No results. Try another spelling or tap the map.</li>';
  res.forEach(x=>{const li=document.createElement('li');li.textContent=x.n;li.onclick=()=>{manual=true;setPin(x.lat,x.lng,null,x.n.split(',')[0]);map.setView([x.lat,x.lng],16);$('#qr').innerHTML=''};$('#qr').appendChild(li)});
 }catch(e){$('#qr').innerHTML='<li>⚠️ '+esc(e.message)+'. Try again, or move the map to set your pickup point.</li>'}
 $('#mapsp').classList.remove('on');searching=false;$('#qb').disabled=false;
}
$('#qb').onclick=doSearch;$('#q').onkeydown=e=>{if(e.key==='Enter')doSearch()};

/* ============ 9. NEARBY STOPS (Overpass / OpenStreetMap) ============ */
/* ===== nearby stops (Overpass / OpenStreetMap) ===== */
/* hav = haversine formula: straight-line distance in km between two lat/lng points */
const hav=(a,b,c,d)=>{const R=6371,r=x=>x*Math.PI/180,h=Math.sin(r(c-a)/2)**2+Math.cos(r(a))*Math.cos(r(c))*Math.sin(r(d-b)/2)**2;return 2*R*Math.asin(Math.sqrt(h))};
/* 'Find stops near pin': asks Overpass for bus stops, stations and platforms within 1 km, sorts by distance, draws markers and a list. Cached per pin position */
$('#near').onclick=async()=>{
 if(!pos){const c=map.getCenter();pos={lat:c.lat,lng:c.lng}}
 $('#nsp').classList.add('on');stopLayer.clearLayers();$('#nl').innerHTML='';
 const q=`[out:json][timeout:15];(node(around:1000,${pos.lat},${pos.lng})[highway=bus_stop];node(around:1000,${pos.lat},${pos.lng})[amenity=bus_station];node(around:1000,${pos.lat},${pos.lng})[public_transport=platform];);out 40;`;
 try{const r=await getJSON('https://overpass-api.de/api/interpreter',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'data='+encodeURIComponent(q)},undefined,TTL.stops,d=>d&&Array.isArray(d.elements)&&!d.remark);if(!r.ok)throw new Error('Stop data service error '+r.status);
  const els=(r.data.elements||[]).filter(e=>Number.isFinite(e.lat)&&Number.isFinite(e.lon)).map(e=>({...e,d:hav(pos.lat,pos.lng,e.lat,e.lon)})).sort((a,b)=>a.d-b.d);
  if(!els.length)$('#nl').innerHTML='<li>No mapped stops within 1 km. This may be an OpenStreetMap gap, not proof that none exist.</li>';
  els.forEach(e=>{const n=(e.tags&&(e.tags.name||e.tags.ref))||'Unnamed stop';L.circleMarker([e.lat,e.lon],{radius:6,color:'#083e8f',fillColor:'#fff',fillOpacity:1}).addTo(stopLayer).bindPopup(esc(n));
   const li=document.createElement('li');li.textContent=`${n} · ${Math.round(e.d*1000)} m`;li.onclick=()=>map.setView([e.lat,e.lon],18);$('#nl').appendChild(li)});
 }catch(e){$('#nl').innerHTML='<li>⚠️ '+esc(e.message)+'</li>'}
 $('#nsp').classList.remove('on');
};

/* ============ 10. ROUTE PLANNER (OSRM road distance + fare/time estimates) ============ */
/* ===== planner ===== */
$('#pl').innerHTML=Object.keys(PL).map(k=>`<option value="${esc(k)}">`).join('');
$('#pref').innerHTML+=Object.entries(CFG).filter(([k])=>k!=='walk').map(([k,v])=>`<option value="${k}">${v.n}</option>`).join('');
/* cfgTable = builds the editable table of fare/speed assumptions; changes update CFG immediately */
function cfgTable(){$('#cfg').innerHTML='<tr><th>Mode</th><th>Base ₱</th><th>₱/km</th><th>km/h</th><th>Wait min</th></tr>'+Object.entries(CFG).filter(([k])=>k!=='walk'&&k!=='car').map(([k,v])=>`<tr><td>${v.i} ${v.n}</td>${['base','pk','sp','wait'].map(f=>`<td><input type="number" step="any" min="0" data-k="${k}" data-f="${f}" value="${v[f]}"></td>`).join('')}</tr>`).join('')}
cfgTable();$('#cfg').oninput=e=>{const t=e.target;CFG[t.dataset.k][t.dataset.f]=+t.value||0};
/* fare = estimated fare for mode m over d km: base + (km beyond the free distance x price per km) */
const fare=(m,d)=>{const c=CFG[m];return d<=0?0:c.base+Math.max(0,d-c.free)*c.pk};
/* resolve = turns typed text into coordinates: known landmark first, otherwise a Nominatim search */
async function resolve(txt){
 if(PL[txt])return{lat:PL[txt][0],lng:PL[txt][1],n:txt};
 const r=await geocode(txt+(/cagayan|cdo/i.test(txt)?'':', Cagayan de Oro'));if(!r.length)throw new Error('Could not find "'+txt+'". Try a nearby landmark or barangay, or pick a suggestion from the list');return{lat:r[0].lat,lng:r[0].lng,n:txt};
}
let destMk=null,startMk=null;
/* showOnMap = switches the map to 'route' view: start and end markers, the drawn route, and the route summary */
function showOnMap(){
 fpEl().classList.add('routing');
 setTimeout(()=>{try{map.invalidateSize();if(!last)return;
  if(destMk)map.removeLayer(destMk);if(startMk)map.removeLayer(startMk);
  const ic=c=>L.divIcon({className:'',html:'<div class="fp-mk '+c+'"></div>',iconSize:[26,26]});
  destMk=L.marker([last.B.lat,last.B.lng],{icon:ic('en')}).addTo(map).bindPopup('Destination: '+esc(last.B.n));
  startMk=L.marker([last.A.lat,last.A.lng],{icon:ic('st')}).addTo(map).bindPopup('Start: '+esc(last.A.n));
  $('#fplbl').textContent='ROUTE';$('#clr').hidden=false;
  $('#gpsinfo').innerHTML='<b>'+esc(last.A.n)+' → '+esc(last.B.n)+'</b><br><small>'+last.km.toFixed(1)+' km · '+esc(last.src)+'</small>';
  map.fitBounds(routeLine?routeLine.getBounds():[[last.A.lat,last.A.lng],[last.B.lat,last.B.lng]],{padding:[60,60]});fpEl().scrollIntoView({behavior:'smooth',block:'start'})}catch(e){}},150)}
/* 'Clear route': removes the route and markers and returns to the start-pin view */
$('#clr').onclick=()=>{
 [routeLine,destMk,startMk].forEach(l=>{if(l)map.removeLayer(l)});routeLine=destMk=startMk=null;
 fpEl().classList.remove('routing');$('#fplbl').textContent='START POINT';$('#clr').hidden=true;
 if(pos){pendingLabel=lastLabel;showInfo(lastLabel||'Pickup point',pos.lat,pos.lng);map.setView([pos.lat,pos.lng],16)}
};
let last=null;
/* 'Compare options': finds start + destination, gets road distance from OSRM (falls back to straight line x 1.3), draws the route, then builds the options list */
$('#go').onclick=async()=>{
 $('#psp').classList.add('on');$('#out').innerHTML='';
 try{
  let A;const ft=$('#from').value.trim();
  if(ft)A=await resolve(ft);else{if(!pos)throw new Error('Type a start place, or move the map pin on the map above to set your start.');A={lat:pos.lat,lng:pos.lng,n:'Map pin'}}
  const dt=$('#to').value.trim();if(!dt)throw new Error('Enter a destination');const B=await resolve(dt);recent(dt);
  let km,min,src='OSRM road distance (calculated)',line=null;
  try{const r=await fj(`https://router.project-osrm.org/route/v1/driving/${A.lng},${A.lat};${B.lng},${B.lat}?overview=full&geometries=geojson`);if(!r.ok)throw 0;const j=await r.json();if(!j.routes||!j.routes[0])throw 0;km=j.routes[0].distance/1000;min=j.routes[0].duration/60;line=j.routes[0].geometry}
  catch(e){km=hav(A.lat,A.lng,B.lat,B.lng)*1.3;src='Straight-line distance × 1.3 (OSRM unavailable)'}
  if(routeLine){map.removeLayer(routeLine);routeLine=null}if(line){routeLine=L.featureGroup([L.geoJSON(line,{style:{color:'#fff',weight:11,opacity:1,lineCap:'round',lineJoin:'round'}}),L.geoJSON(line,{style:{color:'#2f6bff',weight:6,opacity:1,lineCap:'round',lineJoin:'round'}})]).addTo(map)}
  const tv=$('#tt').value||new Date().toTimeString().slice(0,5),h=+tv.slice(0,2),peak=(h>=6&&h<9)||(h>=16&&h<19),mult=peak?1.3:1;
  last={A,B,km,peak,src};show(A,B,km,mult,src,peak);
 }catch(e){$('#out').innerHTML='<div class="note">⚠️ '+esc(e.message)+'</div>'}
 $('#psp').classList.remove('on');
};
/* combos = the list of possible trip combinations for distance d km; each leg is [mode, km] */
function combos(d){
 const W=.4;const x=[];
 if(d<=3)x.push({n:'Walk only',l:[['walk',d]]});
 if(d>1.2){
 x.push({n:'Walk → Jeepney → Walk',l:[['walk',W],['jeep',d-2*W],['walk',W]]});
 x.push({n:'Motorela → Jeepney → Walk',l:[['motorela',Math.min(1.5,d/3)],['jeep',d-Math.min(1.5,d/3)-W],['walk',W]]});
 if(d>2){const a=(d-2*W-.3)/2;x.push({n:'Jeepney → Jeepney (transfer)',l:[['walk',W],['jeep',a],['walk',.3],['jeep',a],['walk',W]]});}
 x.push({n:'Bus → Walk',l:[['walk',W],['bus',d-2*W],['walk',W]]});
 x.push({n:'Minibus → Walk',l:[['walk',W],['minibus',d-2*W],['walk',W]]});
 x.push({n:'Motorcycle ride-hailing → Walk',l:[['moto',d-.2],['walk',.2]]});
 if(d<=6)x.push({n:'Tricycle → Walk',l:[['tricycle',d-.2],['walk',.2]]});
 x.push({n:'Taxi → Direct to destination',l:[['taxi',d]]});
 x.push({n:'Ride-hailing car → Direct',l:[['tnvs',d]]});
 x.push({n:'Private vehicle (direct)',l:[['car',d]]});}
 return x;
}
let favTexts=[];
/* show = for each combination adds up time (slower at rush hour), fare, transfers and walking, applies the filters, sorts, and draws the result cards */
function show(A,B,km,mult,src,peak){
 favTexts=[];
 const pref=$('#pref').value,bud=parseFloat($('#bud').value);
 let o=combos(km).map(c=>{let t=0,f=0,w=0,v=0;c.l.forEach(([m,d])=>{const g=CFG[m];if(m==='walk'){w+=d;t+=d/g.sp*60}else{v++;t+=d/g.sp*60*mult+g.wait;f+=fare(m,d)}});
  const tr=Math.max(0,v-1);return{...c,t:Math.round(t),f:Math.round(f),w,tr,conv:t+tr*8+w*6+f*.25}});
 if(pref)o=o.filter(c=>c.l.some(([m])=>m===pref));
 let over=0;if(!isNaN(bud)){const n=o.length;o=o.filter(c=>c.f<=bud);over=n-o.length}
 const k=({fare:'f',time:'t',tr:'tr',conv:'conv'})[$('#sort').value]||'conv',isCar=c=>c.l.some(([m])=>m==='car')?1:0;
 o.sort((a,b)=>isCar(a)-isCar(b)||a[k]-b[k]||a.t-b.t);
 let h=`<div class="card"><b>${esc(A.n)} → ${esc(B.n)}</b><br>Distance: ${km.toFixed(1)} km <span class="tag">${esc(src)}</span><br>Traffic: <span class="tag">calculated allowance, not live</span> ${peak?'Rush hour: +30% travel time applied.':'Off-peak.'}</div><button class="s" style="width:100%;margin:4px 0 10px" data-act="route">🗺️ Show route on map</button>`;
 const rd=rideData(A.n,B.n);
 if(!o.length)h+='<div class="note">No options match your filters'+(over?` (${over} over budget)`:'')+'. Try a higher budget or "Any" transport.</div>';
 o.forEach((c,i)=>{favTexts[i]=A.n+' → '+B.n+': '+c.n;h+=`<div class="card"><h3>${i===0?'⭐ ':''}${c.l.map(([m])=>CFG[m].i).join(' → ')} ${esc(c.n)}</h3>
 <span class="tag">Estimate · route not verified</span>${c.l.some(([m])=>m==='car')?'<span class="tag">fuel estimate only · parking not included</span>':''}<br>
 ⏱ ~${c.t} min (incl. waiting) · 💰 ${c.f?'~₱'+c.f:'Free'} · 🔁 ${c.tr} transfer${c.tr===1?'':'s'} · 🚶 ${c.w.toFixed(1)} km walking<br>
 <small>${c.l.map(([m,d])=>CFG[m].n+' '+d.toFixed(1)+' km · '+(m==='walk'||fare(m,d)===0?'free':'₱'+Math.round(fare(m,d)))).join(' → ')}</small><br>${rideFor(c,rd)}
 <button class="s" data-act="sched" data-t="${c.t}">Use in scheduler</button> <button class="s" data-act="fav" data-i="${i}">⭐ Save</button></div>`});
 if(o.some(c=>c.l.some(([m])=>m==='jeep')))h+='<small style="color:var(--m)">Jeepney routes are matched by place and road names from the official LPTRP list. Not live and not verified: confirm the route sign and ask the driver.</small>';
 $('#out').innerHTML=h;
}
/* rideData = matches the start and destination words to official jeepney routes (direct routes, routes at one end, and 2-route transfers) */
function rideData(a,b){
 const SK2=['cagayan','campus','oro','philippines','barangay','brgy'];
 const words=t=>{t=String(t||'').toLowerCase();const w=new Set(t.replace(/\(.*?\)/g,' ').replace(/[^a-z\- ]/g,' ').split(/\s+/).filter(x=>x.length>3&&!SKIP.includes(x)&&!SK2.includes(x)));
  if(/ustp/.test(t)){w.add('lapasan');w.add('recto')}return[...w]};
 const sw=words(a),dw=words(b),txt=r=>(r.code+' '+r.from+' '+r.to+' '+r.via).toLowerCase(),serves=(r,w)=>w.some(k=>txt(r).includes(k));
 const ok=ROUTES.filter(r=>r.status==='official');
 const both=sw.length&&dw.length?ok.filter(r=>serves(r,sw)&&serves(r,dw)).sort((x,y)=>x.km-y.km):[];
 const sOnly=sw.length?ok.filter(r=>serves(r,sw)&&!serves(r,dw)).sort((x,y)=>x.km-y.km):[];
 const dOnly=dw.length?ok.filter(r=>serves(r,dw)&&!serves(r,sw)).sort((x,y)=>x.km-y.km):[];
 const ends=r=>[r.from,r.to].map(x=>x.toLowerCase()),tr=[];
 sOnly.slice(0,40).forEach(x=>dOnly.slice(0,40).forEach(y=>{const c=ends(x).find(e=>ends(y).includes(e));if(c&&tr.length<2&&!tr.some(t=>t.x.code===x.code&&t.y.code===y.code))tr.push({x,y,c})}));
 return{both,sOnly,dOnly,tr};
}
/* rideFor = writes the 'What to ride' box for one option, using the routes found by rideData */
function rideFor(c,rd){
 const legs=c.l.filter(([m])=>m==='jeep'),nj=legs.length;
 const pf=(r,k)=>'₱'+Math.round(fare('jeep',Math.max(0.1,Math.min(k,r.km/2))));
 const row=(r,k)=>`<div style="margin:5px 0">🚌 <b>${esc(r.code)}</b> ${esc(r.from)} ⇄ ${esc(r.to)} · <b>~${pf(r,k)}</b><br><small>via ${esc(r.via)}</small></div>`;
 const box=x=>`<div style="background:rgba(255,212,90,.1);border-left:3px solid #ffd45a;border-radius:8px;padding:6px 10px;margin:8px 0">${x}</div>`;
 if(c.l.some(([m])=>m==='minibus'))return box('<small>Minibus routes are not in the official route list and the fare here is a placeholder (same as the city bus). Ask at the terminal or the driver, and edit the numbers under "Edit fare and speed assumptions".</small>');
 if(!nj)return '<small>Pickup/drop-off: use "Find stops near pin" on the map.</small>';
 if(nj>=2){
  const k1=legs[0][1],k2=legs[1][1];
  if(rd.tr.length)return box('<b>What to ride (transfer)</b>'+rd.tr.map(t=>`<div style="margin:5px 0">1️⃣ <b>${esc(t.x.code)}</b> to ${esc(t.c.replace(/\b\w/g,m=>m.toUpperCase()))} · <b>~${pf(t.x,k1)}</b><br>2️⃣ then <b>${esc(t.y.code)}</b> toward your destination · <b>~${pf(t.y,k2)}</b></div>`).join(''));
  if(rd.sOnly.length||rd.dOnly.length)return box('<b>What to ride</b>'+(rd.sOnly.length?'<div><small>Near your start:</small></div>'+rd.sOnly.slice(0,2).map(r=>row(r,k1)).join(''):'')+(rd.dOnly.length?'<div><small>Near your destination:</small></div>'+rd.dOnly.slice(0,2).map(r=>row(r,k2)).join(''):''));
  return box('<small>No official route name matched these places. Ask drivers or check the Directory tab.</small>');
 }
 const k=legs[0][1];
 if(rd.both.length)return box('<b>What to ride</b>'+rd.both.slice(0,3).map(r=>row(r,k)).join('')+(rd.both.length>3?`<small>+${rd.both.length-3} more in the Directory tab.</small>`:'')+'<div><small>Fare is for your trip distance, not the whole route.</small></div>');
 if(rd.sOnly.length||rd.dOnly.length)return box('<small>No single jeepney route lists both places. Try the transfer option.</small>');
 return box('<small>No official route name matched these places. Ask drivers or check the Directory tab.</small>');
}
['pref','sort'].forEach(i=>$('#'+i).onchange=()=>{if(last)show(last.A,last.B,last.km,last.peak?1.3:1,last.src,last.peak)});
/* useSched = copies an option's travel time into the scheduler and opens that tab */
function useSched(t){$('#ct').value=t;document.querySelector('[data-s=sch-s]').click()}
$('#out').addEventListener('click',e=>{const b=e.target.closest('[data-act]');if(!b)return;const a=b.dataset.act;
 if(a==='route')showOnMap();else if(a==='sched')useSched(Math.max(0,Math.min(1440,+b.dataset.t||0)));
 else if(a==='fav'){const t=favTexts[+b.dataset.i];if(t){saveFav(t);b.textContent='✓ Saved'}}});
/* saveFav = stores a route in Saved routes (max 20) */
function saveFav(s){const f=ls.get('fav').filter(x=>x!==s);f.unshift(s);ls.set('fav',f.slice(0,20));}
/* lists = fills the Saved routes and Recent searches lists; clicking a recent search runs it again */
function lists(){['fav','rec'].forEach(k=>{const a=ls.get(k);$('#'+k).innerHTML=a.length?a.map(x=>`<li>${esc(x)}</li>`).join(''):'<li>Nothing here yet.</li>'});
 document.querySelectorAll('#rec li').forEach(li=>li.onclick=()=>{$('#q').value=li.textContent;document.querySelector('[data-s=map-s]').click();doSearch()})}

/* ============ 11. WEATHER (Open-Meteo) ============ */
/* ===== weather (Open-Meteo, no key) ===== */
const WC={0:'Clear',1:'Mostly clear',2:'Partly cloudy',3:'Overcast',45:'Fog',48:'Fog',51:'Light drizzle',53:'Drizzle',55:'Heavy drizzle',61:'Light rain',63:'Rain',65:'Heavy rain',80:'Rain showers',81:'Rain showers',82:'Violent showers',95:'Thunderstorm',96:'Thunderstorm with hail',99:'Thunderstorm with hail'};
let rainP=0,wxAt=0,wxKey='';
/* weather = gets current conditions for the pin (or central CDO), shows advice such as umbrella/heat tips, and stores the rain chance for the scheduler. Cached 10 min */
async function weather(){
 const la=pos?pos.lat:8.4542,lo=pos?pos.lng:124.6319,key=la.toFixed(2)+','+lo.toFixed(2);
 if(Date.now()-wxAt<300000&&key===wxKey)return;wxKey=key;$('#wsp').classList.add('on');
 try{const r=await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${la}&longitude=${lo}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&hourly=precipitation_probability&timezone=Asia%2FManila&forecast_days=1`,{},undefined,TTL.weather,d=>d&&d.current&&d.hourly);
  if(!r.ok)throw new Error('Weather service error '+r.status);const j=r.data,c=j.current;if(!c||typeof c.time!=='string'||!j.hourly)throw new Error('Weather service sent unexpected data');const hr=+c.time.slice(11,13);rainP=(j.hourly.precipitation_probability||[])[hr]??0;wxAt=Date.now();
  const tips=[];if(rainP>=40||c.weather_code>=51)tips.push('☂️ Bring an umbrella or raincoat.');if(rainP>=60||c.weather_code>=61)tips.push('⏳ Allow 10–20 extra minutes; roads and waiting areas can be slow and wet.');
  if(c.weather_code>=95)tips.push('⛈️ Thunderstorm: avoid open areas and wait it out in a safe place if you can.');if(c.weather_code===82||c.weather_code===65)tips.push('🌧️ Heavy rain: check PAGASA advisories and school notices before leaving.');if(c.temperature_2m>=33)tips.push('🥵 Hot: bring water.');
  $('#wx').innerHTML=`<div class="big">${Math.round(c.temperature_2m)}°C</div>${WC[c.weather_code]||'Code '+c.weather_code}<br>Feels like ${Math.round(c.apparent_temperature)}°C · Rain chance this hour: ${rainP}% · Wind ${c.wind_speed_10m} km/h<br><small>Updated ${esc(c.time.replace('T',' '))} (Asia/Manila) · ${pos?'for your map pin':'for central Cagayan de Oro (move the map pin for local data)'} · Source: Open-Meteo</small>
  ${tips.length?'<div class="note">'+tips.join('<br>')+'</div>':'<div class="note ok">No special weather advice right now.</div>'}
  <p><small>Official warnings: Open-Meteo has none. Check <a href="https://www.pagasa.dost.gov.ph" target="_blank" rel="noopener noreferrer">PAGASA</a>.</small></p>`;
 }catch(e){$('#wx').innerHTML='<div class="note">⚠️ '+esc(e.message)+'. Check your internet connection and try again.</div>'}
 $('#wsp').classList.remove('on');
}

/* ============ 12. DEPARTURE SCHEDULER ============ */
/* ===== scheduler ===== */
/* 'Calculate': leave time = class time - (commute + waiting + allowance + traffic % + 10 min if rain chance >= 50%) */
$('#cc').onclick=async()=>{
 if($('#cwx').checked&&!wxAt)await weather();
 const [h,m]=($('#cs').value||'08:00').split(':').map(Number),cl=(v,hi)=>Math.max(0,Math.min(hi,+v||0)),ct=cl($('#ct').value,1440),w=cl($('#cw').value,1440),a=cl($('#ca').value,1440),p=cl($('#cp').value,300);
 const tr=Math.round(ct*p/100),wx=($('#cwx').checked&&rainP>=50)?10:0,tot=Math.round(ct+w+a+tr+wx);
 let t=((h*60+m-tot)%1440+1440)%1440;const f=x=>String(Math.floor(x/60)).padStart(2,'0')+':'+String(x%60).padStart(2,'0');
 $('#so').innerHTML=`<div class="card"><div class="big">Leave by ${f(t)}</div>Class at ${f(h*60+m)}. Total buffer ${tot} min = commute ${ct} + waiting ${w} + allowance ${a} + traffic ${tr}`+(wx?` + rain ${wx}`:'')+`.<br><small>Estimate only. Use the Planner for a commute time, and see Weather for rain chance.</small></div>`;
};

/* ============ 13. DIRECTORY & START-UP ============ */
/* ===== directory ===== */
$('#dir').innerHTML=MODES.map(([i,n,d,...t])=>`<div class="card"><h3>${i} ${n}</h3>${d}<br>${t.map(([x,k])=>`<span class="tag${k==='ok'?' ok':''}">${esc(x)}</span>`).join('')}</div>`).join('');
/* renderRoutes = lists the official jeepney routes that match the filter box */
function renderRoutes(){
 const q=($('#rtq').value||'').toLowerCase().trim();
 const list=ROUTES.filter(r=>!q||(r.code+' '+r.from+' '+r.to+' '+r.via).toLowerCase().includes(q));
 $('#rtc').textContent=list.length+' of '+ROUTES.length+' routes · distance = inbound + outbound as listed';
 $('#rt').innerHTML=list.length?list.map(r=>`<div class="card"><b>${esc(r.code)}</b> ${esc(r.from)} ⇄ ${esc(r.to)} <span class="tag ${r.status==='official'?'ok':''}">${r.status==='official'?'Official LPTRP route':'Not yet operational (per plan site)'}</span><br><small>About ${r.km} km round trip · full route ≈ ₱${Math.round(fare('jeep',r.km/2))} one way · ${esc(r.via)}</small></div>`).join(''):'<div class="note">No route matches that search. Try a barangay name like Bulua, or a terminal like Agora.</div>';
}
$('#rtq').oninput=renderRoutes;renderRoutes();
(()=>{const d=new Date();$('#tt').value=String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')})();
/* Saved tab: 'Clear' button deletes saved routes and recent searches from this device */
$('#wipe').onclick=()=>{if(confirm('Delete all saved routes and recent searches from this device?')){ls.set('fav',[]);ls.set('rec',[]);lists()}};
/* segShow = switches between the Fares pane and the Routes & Directory pane */
function segShow(w){$('#pane-fare').hidden=w!=='fare';$('#pane-dir').hidden=w!=='dir';$('#seg-fare').classList.toggle('on',w==='fare');$('#seg-dir').classList.toggle('on',w==='dir')}
$('#seg-fare').onclick=()=>segShow('fare');$('#seg-dir').onclick=()=>segShow('dir');
/* Start-up: draw the saved lists and the fare cards once */
lists();renderFares();

/* ============ 14. UI SCREEN PREVIEWS (button at the top right) ============ */
/* Opens the full-screen gallery of screen designs; clicking a card shows it large. */
(()=> {
 const overlay=document.getElementById('design-overlay');
 const view=document.getElementById('design-view');
 const large=document.getElementById('design-large');
 document.getElementById('design-launch').addEventListener('click',()=>overlay.classList.add('open'));
 document.getElementById('design-close').addEventListener('click',()=>overlay.classList.remove('open'));
 document.querySelectorAll('.design-card').forEach(card=>card.addEventListener('click',()=>{
   large.src=card.dataset.src; large.alt=card.dataset.label; view.classList.add('open');
 }));
 document.getElementById('design-view-close').addEventListener('click',()=>view.classList.remove('open'));
 view.addEventListener('click',e=>{if(e.target===view)view.classList.remove('open')});
})();
