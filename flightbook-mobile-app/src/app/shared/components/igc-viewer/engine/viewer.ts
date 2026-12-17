/**
 * Cesium viewer configured exclusively with swisstopo data (no Cesium ion):
 * quantized-mesh terrain, SWISSIMAGE orthophotos and swissBUILDINGS3D tiles.
 */
import {
  Cartesian3,
  Cartographic,
  Cesium3DTileset,
  CesiumTerrainProvider,
  Color,
  Credit,
  CreditDisplay,
  ImageryLayer,
  Ion,
  Math as CesiumMath,
  Rectangle,
  UrlTemplateImageryProvider,
  Viewer,
  WebMercatorTilingScheme,
  sampleTerrain,
  sampleTerrainMostDetailed,
} from 'cesium';
import type { LatLon, TerrainSamplers } from '../core/altitude';
import { SWISS_BOUNDS } from '../core/swiss-bounds';

export const SWISSTOPO_TERRAIN_URL = 'https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/';
export const SWISSIMAGE_URL =
  'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg';
export const SWISSBUILDINGS_URL =
  'https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/tileset.json';

/** Fixed terrain level for the barogram ground profile (~10–20 m resolution, fast). */
const PROFILE_TERRAIN_LEVEL = 13;

/** Bounding box of the swisstopo coverage (Switzerland + margin). */
const SWISS_RECTANGLE = Rectangle.fromDegrees(
  SWISS_BOUNDS.west,
  SWISS_BOUNDS.south,
  SWISS_BOUNDS.east,
  SWISS_BOUNDS.north,
);

/*
 * Mobile tuning (battery, GPU, memory). The standalone viewer used SSE 2 and
 * 400 cached tiles; on a phone that is the difference between a warm device and
 * iOS killing the WebView for memory.
 */
/** Terrain/imagery detail: higher = coarser, fewer tiles. Cesium's default is 2. */
const GLOBE_MAXIMUM_SCREEN_SPACE_ERROR = 4;
const GLOBE_TILE_CACHE_SIZE = 150;
const BUILDINGS_MAXIMUM_SCREEN_SPACE_ERROR = 24;
/** Frame cap while something moves; idle frames are skipped by requestRenderMode anyway. */
const TARGET_FRAME_RATE = 30;

/** How the initial view finished loading. */
export type FirstViewResult = 'loaded' | 'timeout' | 'terrain-failed';
/** Never keep the loading view up longer than this. */
const FIRST_VIEW_TIMEOUT_MS = 20_000;

export interface SwissViewer {
  viewer: Viewer;
  /** Resolves once terrain and the first imagery tiles of the overview are loaded (or on timeout). */
  firstView: Promise<FirstViewResult>;
  terrainSamplers: TerrainSamplers;
  /** swissBUILDINGS3D: loaded on first enable, hidden (not unloaded) on disable. */
  setBuildings(visible: boolean): void;
}

export function createViewer(container: HTMLElement): SwissViewer {
  // Make sure nothing can silently fall back to Cesium ion.
  Ion.defaultAccessToken = '';
  // Replace the default "Cesium ion" logo credit with a plain library credit.
  CreditDisplay.cesiumCredit = new Credit('CesiumJS', true);

  const viewer = new Viewer(container, {
    baseLayer: false,
    baseLayerPicker: false,
    geocoder: false,
    timeline: false,
    animation: false,
    homeButton: false,
    sceneModePicker: false,
    navigationHelpButton: false,
    fullscreenButton: false,
    infoBox: false,
    selectionIndicator: false,
    scene3DOnly: true,
    skyBox: false,
    requestRenderMode: true,
    maximumRenderTimeChange: Number.POSITIVE_INFINITY,
    targetFrameRate: TARGET_FRAME_RATE,
    contextOptions: { webgl: { preserveDrawingBuffer: false, powerPreference: 'low-power' } },
  });

  const { scene } = viewer;
  scene.globe.baseColor = Color.fromCssColorString('#5b6b5a');
  scene.globe.depthTestAgainstTerrain = true;
  scene.globe.maximumScreenSpaceError = GLOBE_MAXIMUM_SCREEN_SPACE_ERROR;
  scene.globe.tileCacheSize = GLOBE_TILE_CACHE_SIZE;

  const swissCredit = new Credit('© swisstopo', true);
  viewer.imageryLayers.add(
    new ImageryLayer(
      new UrlTemplateImageryProvider({
        url: SWISSIMAGE_URL,
        tilingScheme: new WebMercatorTilingScheme(),
        rectangle: SWISS_RECTANGLE,
        minimumLevel: 0,
        maximumLevel: 20,
        credit: swissCredit,
      }),
    ),
  );

  const terrainReady = CesiumTerrainProvider.fromUrl(SWISSTOPO_TERRAIN_URL, {
    credit: swissCredit,
  });
  terrainReady
    .then((provider) => {
      if (viewer.isDestroyed()) return;
      viewer.terrainProvider = provider;
      scene.requestRender();
    })
    .catch((err: unknown) => console.error('[igc-viewer] swisstopo terrain failed to load', err));

  let buildings: Promise<Cesium3DTileset | null> | null = null;
  let buildingsVisible = false;
  const setBuildings = (visible: boolean) => {
    buildingsVisible = visible;
    if (visible && !buildings) {
      buildings = Cesium3DTileset.fromUrl(SWISSBUILDINGS_URL, {
        maximumScreenSpaceError: BUILDINGS_MAXIMUM_SCREEN_SPACE_ERROR,
      })
        .then((tileset): Cesium3DTileset | null => {
          if (viewer.isDestroyed()) return null;
          scene.primitives.add(tileset);
          return tileset;
        })
        .catch((err: unknown): null => {
          console.warn('[igc-viewer] swissbuildings3d failed to load', err);
          buildings = null; // allow a retry on the next toggle
          return null;
        });
    }
    void buildings?.then((tileset) => {
      if (!tileset || viewer.isDestroyed()) return;
      tileset.show = buildingsVisible;
      scene.requestRender();
    });
  };

  showSwissOverview(viewer);

  const firstView = new Promise<FirstViewResult>((resolve) => {
    const timer = window.setTimeout(() => resolve('timeout'), FIRST_VIEW_TIMEOUT_MS);
    terrainReady.then(
      () => {
        if (viewer.isDestroyed()) return;
        const remove = scene.postRender.addEventListener(() => {
          if (!scene.globe.tilesLoaded) return;
          remove();
          window.clearTimeout(timer);
          resolve('loaded');
        });
        scene.requestRender();
      },
      () => {
        window.clearTimeout(timer);
        resolve('terrain-failed');
      },
    );
  });

  const toCarto = (positions: LatLon[]) =>
    positions.map((p) => Cartographic.fromDegrees(p.lon, p.lat));
  const terrainSamplers: TerrainSamplers = {
    profile: async (positions) => {
      const provider = await terrainReady;
      const result = await sampleTerrain(provider, PROFILE_TERRAIN_LEVEL, toCarto(positions));
      return result.map((c) => c.height);
    },
    precise: async (positions) => {
      const provider = await terrainReady;
      const result = await sampleTerrainMostDetailed(provider, toCarto(positions));
      return result.map((c) => c.height);
    },
  };

  return { viewer, firstView, terrainSamplers, setBuildings };
}

/** Initial view: oblique look over the Bernese/Valais Alps. */
export function showSwissOverview(viewer: Viewer): void {
  viewer.camera.setView({
    destination: Cartesian3.fromDegrees(7.95, 46.05, 42_000),
    orientation: {
      heading: CesiumMath.toRadians(15),
      pitch: CesiumMath.toRadians(-28),
      roll: 0,
    },
  });
}
