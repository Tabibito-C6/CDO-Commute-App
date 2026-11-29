# CDO Commute & Route Planner

A lightweight, mobile-friendly web application built to help commuters navigate Cagayan de Oro City (CDO). It combines interactive mapping, local route calculation, live weather conditions, and peak-hour travel time estimation using open-source data APIs.

**Live Demo:** [https://\<your-username\>.github.io/\<your-repo-name\>/](https://<your-username>.github.io/<your-repo-name>/)

---

## Features

* **Interactive Map & Geocoding:** Search streets, landmarks, and destinations across Cagayan de Oro using OpenStreetMap and Nominatim.
* **Route & Commute Planning:** Calculates road distances and travel durations via OSRM, factoring in a peak-hour congestion model (`06:00–09:00` and `16:00–19:00`) for local rush hours.
* **Live Local Weather & Advisories:** Displays real-time temperature, rain probability, wind speed, and commuter travel tips for Cagayan de Oro via Open-Meteo.
* **Responsive Design:** Includes desktop and mobile layouts, accessible keyboard focus states, and built-in client-side caching to minimize redundant API calls.

---

## Tech Stack & APIs

* **Frontend:** HTML5, CSS3, Vanilla JavaScript (ES6+)
* **Mapping Library:** [Leaflet.js](https://leafletjs.com/)
* **Open Data Services:**
  * [OpenStreetMap](https://www.openstreetmap.org/) (Map Tiles, Nominatim Geocoding & Overpass API)
  * [OSRM](http://project-osrm.org/) (Routing & Distance Calculation)
  * [Open-Meteo](https://open-meteo.com/) (Real-Time Weather Forecast)

---

## Project Structure

```text
├── index.html   # Main application markup and Content Security Policy
├── style.css    # Responsive layout, component styles, and visual theme
├── script.js    # Map initialization, API caching, routing, and weather logic
└── README.md    # Project documentation
