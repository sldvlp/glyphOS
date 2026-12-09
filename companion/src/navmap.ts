// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The Navigator's map in the app, in glyphOS's own look: black, the roads in green (the bigger the
 * brighter), water and parks barely there, the names in small green letters. MapLibre with
 * OpenFreeMap's vector tiles (OpenStreetMap, no key).
 */
import maplibregl, { type GeoJSONSource, type StyleSpecification } from "maplibre-gl";
import type { LonLat } from "../../runtime/src/nav.ts";

const GREEN = "#3dff6e";
const GREEN_LIT = "#5cff86";
type FC = { type: "FeatureCollection"; features: F[] };
type F = { type: "Feature"; properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } };

const STYLE: StyleSpecification = {
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: { omt: { type: "vector", url: "https://tiles.openfreemap.org/planet" } },
  layers: [
    { id: "bg", type: "background", paint: { "background-color": "#000" } },
    { id: "water", type: "fill", source: "omt", "source-layer": "water", paint: { "fill-color": "#04180c" } },
    { id: "park", type: "fill", source: "omt", "source-layer": "park", paint: { "fill-color": "#030f07" } },
    { id: "building", type: "fill", source: "omt", "source-layer": "building", minzoom: 14, paint: { "fill-color": "#07130a", "fill-outline-color": "#0d2614" } },
    { id: "road-minor", type: "line", source: "omt", "source-layer": "transportation",
      filter: ["in", ["get", "class"], ["literal", ["minor", "service", "track", "path"]]],
      paint: { "line-color": "#11361c", "line-width": ["interpolate", ["linear"], ["zoom"], 12, 0.5, 17, 4] } },
    { id: "road-mid", type: "line", source: "omt", "source-layer": "transportation",
      filter: ["in", ["get", "class"], ["literal", ["secondary", "tertiary"]]],
      paint: { "line-color": "#1d6b35", "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.6, 17, 7] } },
    { id: "road-major", type: "line", source: "omt", "source-layer": "transportation",
      filter: ["in", ["get", "class"], ["literal", ["motorway", "trunk", "primary"]]],
      paint: { "line-color": "#2c9a4c", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.8, 17, 9] } },
    { id: "rail", type: "line", source: "omt", "source-layer": "transportation", filter: ["==", ["get", "class"], "rail"],
      paint: { "line-color": "#16401f", "line-width": 1, "line-dasharray": [3, 3] } },
    { id: "road-name", type: "symbol", source: "omt", "source-layer": "transportation_name", minzoom: 14,
      layout: { "symbol-placement": "line", "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 11 },
      paint: { "text-color": "#3a8c52", "text-halo-color": "#000", "text-halo-width": 1.4 } },
    // Metro, trains, trams: a green ring with its name, from far; the places to eat, drink and shop: a
    // dot with its name, close up.
    { id: "poi-food", type: "circle", source: "omt", "source-layer": "poi", minzoom: 15,
      filter: ["in", ["get", "class"], ["literal", ["restaurant", "fast_food", "cafe", "bar", "beer", "ice_cream", "bakery"]]],
      paint: { "circle-radius": 3, "circle-color": "#2c9a4c" } },
    { id: "poi-shop", type: "circle", source: "omt", "source-layer": "poi", minzoom: 16,
      filter: ["in", ["get", "class"], ["literal", ["shop", "grocery", "clothing_store", "pharmacy", "bank", "cinema", "theatre", "museum", "hospital"]]],
      paint: { "circle-radius": 2.5, "circle-color": "#1d6b35" } },
    { id: "poi-label", type: "symbol", source: "omt", "source-layer": "poi", minzoom: 16,
      filter: ["in", ["get", "class"], ["literal", ["restaurant", "fast_food", "cafe", "bar", "beer", "ice_cream", "bakery", "pharmacy", "cinema", "theatre", "museum", "hospital"]]],
      layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 10, "text-offset": [0, 0.9], "text-anchor": "top", "text-optional": true },
      paint: { "text-color": "#3a8c52", "text-halo-color": "#000", "text-halo-width": 1.2 } },
    { id: "transit", type: "circle", source: "omt", "source-layer": "poi", minzoom: 12,
      filter: ["any", ["==", ["get", "class"], "railway"], ["in", ["get", "subclass"], ["literal", ["subway", "station", "tram_stop", "halt"]]]],
      paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 3, 16, 7], "circle-color": "#000", "circle-stroke-color": GREEN_LIT, "circle-stroke-width": 2 } },
    { id: "transit-label", type: "symbol", source: "omt", "source-layer": "poi", minzoom: 13,
      filter: ["any", ["==", ["get", "class"], "railway"], ["in", ["get", "subclass"], ["literal", ["subway", "station", "tram_stop", "halt"]]]],
      layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 11, "text-offset": [0, 1.1], "text-anchor": "top", "text-optional": true },
      paint: { "text-color": GREEN_LIT, "text-halo-color": "#000", "text-halo-width": 1.5 } },
    { id: "place", type: "symbol", source: "omt", "source-layer": "place",
      layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": ["interpolate", ["linear"], ["zoom"], 10, 11, 15, 14], "text-transform": "uppercase", "text-letter-spacing": 0.12 },
      paint: { "text-color": "#4fbf6c", "text-halo-color": "#000", "text-halo-width": 1.5 } },
  ],
};

const empty = { type: "FeatureCollection", features: [] } as FC;
const line = (pts: LonLat[], props: Record<string, unknown> = {}): F =>
  ({ type: "Feature", properties: props, geometry: { type: "LineString", coordinates: pts } });
const point = (at: LonLat): F => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: at } });

export class NavMap {
  private map: maplibregl.Map | null = null;
  private ready = false;
  private pending: (() => void)[] = [];
  private readonly el: HTMLElement;
  /** A tap on the map: a place chosen there. */
  onPick: ((lat: number, lon: number) => void) | null = null;
  private choose: ((k: number) => void) | null = null;

  /** Where it opens before the GPS has a fix (the Weather app's city). */
  start: [number, number] = [9.19, 45.4642];

  constructor(el: HTMLElement) {
    this.el = el;
  }



  private when(fn: () => void): void {
    if (this.ready) fn(); else this.pending.push(fn);
  }

  private set(id: string, data: FC): void {
    (this.map?.getSource(id) as GeoJSONSource | undefined)?.setData(data);
  }

  /** Once its box is on screen. */
  show(): void {
    if (!this.map) {
      // Light to draw: at most twice the screen's pixels (an iPhone's 3x drew 2.25 times as many
      // for nothing), no fading in of labels and tiles, no rotation by touch.
      this.map = new maplibregl.Map({
        container: this.el, style: STYLE, center: this.start, zoom: 13, attributionControl: { compact: true },
        pitchWithRotate: false, dragRotate: false, touchPitch: false, pixelRatio: Math.min(2, window.devicePixelRatio || 1),
        fadeDuration: 0, maxTileCacheSize: 200, refreshExpiredTiles: false, crossSourceCollisions: false,
      });
      this.map.touchZoomRotate.disableRotation();
      this.map.on("load", () => {
        const m = this.map!;
        for (const id of ["others", "route", "me", "target"]) m.addSource(id, { type: "geojson", data: empty });
        m.addLayer({ id: "others", type: "line", source: "others", paint: { "line-color": GREEN, "line-opacity": 0.35, "line-width": 4, "line-dasharray": [1, 2] } });
        m.addLayer({ id: "route-glow", type: "line", source: "route", paint: { "line-color": GREEN, "line-opacity": 0.18, "line-width": 14, "line-blur": 4 } });
        m.addLayer({ id: "route", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": GREEN, "line-width": 5 } });
        m.addLayer({ id: "target", type: "circle", source: "target", paint: { "circle-radius": 9, "circle-color": "#000", "circle-stroke-color": GREEN, "circle-stroke-width": 3 } });
        m.addLayer({ id: "me-halo", type: "circle", source: "me", paint: { "circle-radius": 14, "circle-color": GREEN, "circle-opacity": 0.18 } });
        m.addLayer({ id: "me", type: "circle", source: "me", paint: { "circle-radius": 6, "circle-color": GREEN, "circle-stroke-color": "#000", "circle-stroke-width": 2 } });
        m.on("click", "others", e => { const k = e.features?.[0]?.properties?.k; if (k != null) this.choose?.(Number(k)); });
        m.on("click", e => {
          if (m.queryRenderedFeatures(e.point, { layers: ["others"] }).length) return;
          this.onPick?.(e.lngLat.lat, e.lngLat.lng);
        });
        this.ready = true;
        for (const fn of this.pending.splice(0)) fn();
      });
    }
    setTimeout(() => this.map?.resize(), 380); // after the page slid in
  }

  here(lat: number, lon: number): void {
    this.when(() => {
      const first = !this.located;
      this.located = true;
      this.set("me", { type: "FeatureCollection", features: [point([lon, lat])] });
      if (first && !this.hasRoute) this.map!.jumpTo({ center: [lon, lat], zoom: 14 });
    });
  }

  private hasRoute = false;
  private located = false;

  to(at: LonLat | null): void {
    this.when(() => {
      this.set("target", { type: "FeatureCollection", features: at ? [point(at)] : [] });
      if (at && !this.hasRoute) this.map!.easeTo({ center: at, zoom: 14 });
    });
  }

  private fit(lines: LonLat[][]): void {
    const all = lines.flat();
    if (!all.length) return;
    const b = new maplibregl.LngLatBounds(all[0], all[0]);
    for (const p of all) b.extend(p);
    this.map!.fitBounds(b, { padding: 40, duration: 600 });
  }

  way(pts: LonLat[]): void {
    this.when(() => {
      this.hasRoute = pts.length > 0;
      this.set("others", empty);
      this.set("route", { type: "FeatureCollection", features: pts.length ? [line(pts)] : [] });
      if (pts.length) this.fit([pts]);
    });
  }

  /** Several ways at once: the chosen one bright, the others dashed (a tap on one chooses it). */
  ways(lines: LonLat[][], chosen: number, choose: (k: number) => void): void {
    this.choose = choose;
    this.when(() => {
      this.hasRoute = lines.length > 0;
      this.set("others", { type: "FeatureCollection", features: lines.map((l, k) => line(l, { k })).filter((_, k) => k !== chosen) });
      this.set("route", { type: "FeatureCollection", features: lines[chosen] ? [line(lines[chosen])] : [] });
      if (lines.length) this.fit(lines);
    });
  }

  clear(): void {
    this.when(() => {
      this.hasRoute = false;
      this.set("others", empty);
      this.set("route", empty);
    });
  }
}
