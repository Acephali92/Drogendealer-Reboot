/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_USE_MOCKS?: 'all' | 'hybrid' | 'off';
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Aus docs/game-design/parameters.toml beim Build erzeugt (vite/gameParams.ts, ADR-020). */
declare module 'virtual:game-images' {
  export const imageFallbacks: Record<
    'goods' | 'vehicles' | 'weapons' | 'armor' | 'crew' | 'ships',
    string | null
  >;
}
declare module 'virtual:game-params' {
  const params: Record<string, unknown>;
  export default params;
}
declare module 'virtual:game-labels' {
  export const eventNames: Record<string, string>;
  export const commodityNames: Record<string, string>;
}
/** Aus data/real-world/*.json (ADR-025, T-128). Nur für den Mock-Server. */
declare module 'virtual:real-world' {
  interface RealWorldFile<T> {
    source: string;
    url: string;
    license: string;
    license_name?: string;
    license_url: string;
    attribution: string;
    retrieved: string;
    data: Record<string, T>;
  }
  const realWorld: {
    population: RealWorldFile<{
      name: string;
      country: string;
      population: number;
      year: number;
      eurostat_label: string;
    }>;
    bigMac: RealWorldFile<{
      index_entity: string;
      date: string;
      dollar_price: number;
      eur_raw_valuation: number;
    }>;
  };
  export default realWorld;
}
