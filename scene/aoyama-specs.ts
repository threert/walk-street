// Shared Aoyama-Koji storefront & building specifications (used by both offline Nanite DAG compiler and runtime).
import type { BuildingSpec } from "./buildings.ts";

export const BUILDINGS: BuildingSpec[] = [
  // West Side (x = -6.1, facing +X) — natural mixed Tokyo color temperatures (neutral daylight/LED & soft warm ivory)
  {
    id: "w_bakery", side: "west", z0: -40, z1: -27.2, depth: 11, floors: 4, floorH: 3.15,
    facade: "brickWarm", trim: "concrete", fascia: "f_bakery", blade: "b_bakery", bladeY: 5.0,
    interior: "int_bakery", canopy: "awning_navy", balconies: true,
    shopLightColor: 0xf4eadb, shopLightIntensity: 260,
  },
  {
    id: "w_cafe", side: "west", z0: -27, z1: -13.2, depth: 10.5, floors: 3, floorH: 3.25,
    facade: "brickDark", trim: "darkWood", fascia: "f_cafe", blade: "b_cafe", bladeY: 4.8,
    interior: "int_cafe", canopy: "awning_ochre", balconies: true,
    shopLightColor: 0xf2dfc4, shopLightIntensity: 290,
  },
  {
    id: "w_books", side: "west", z0: -13, z1: -1.2, depth: 10, floors: 3, floorH: 3.1,
    facade: "tileCream", trim: "cedar", fascia: "f_books", blade: "b_books", bladeY: 5.2,
    interior: "int_books", canopy: "eaves_tile", koshi: true, pitchedRoof: true,
    shopLightColor: 0xf4ece0, shopLightIntensity: 250, poster: "poster_jazz",
  },
  {
    id: "w_gallery", side: "west", z0: -1, z1: 12.2, depth: 12, floors: 5, floorH: 3.45,
    facade: "concreteArch", trim: "concrete", fascia: "f_gallery", blade: "b_gallery", bladeY: 7.4,
    interior: "int_gallery", canopy: "flat_dark", balconies: false,
    shopLightColor: 0xf2f4f6, shopLightIntensity: 310, poster: "poster_art",
  },
  {
    id: "w_vinyl", side: "west", z0: 12.4, z1: 25.8, depth: 11, floors: 4, floorH: 3.3,
    facade: "tileSlate", trim: "darkWood", fascia: "f_vinyl", blade: "b_vinyl", bladeY: 5.5,
    interior: "int_vinyl", canopy: "awning_burgundy", balconies: true,
    shopLightColor: 0xefe0cb, shopLightIntensity: 260,
  },
  {
    id: "w_mart", side: "west", z0: 26, z1: 40, depth: 11.5, floors: 4, floorH: 3.1,
    facade: "plasterBeige", trim: "concrete", fascia: "f_mart",
    interior: "int_bakery", canopy: "flat_dark", balconies: true,
    shopLightColor: 0xeaf2f8, shopLightIntensity: 360,
  },

  // East Side (x = +6.1, facing -X; split cleanly by Lantern Alley at z = 3.8..9.6)
  {
    id: "e_bar", side: "east", z0: -40, z1: -26.2, depth: 11, floors: 4, floorH: 3.35,
    facade: "claddingDark", trim: "concrete", fascia: "f_bar", blade: "b_bar", bladeY: 5.8,
    interior: "int_vinyl", canopy: "flat_dark", balconies: true,
    shopLightColor: 0xeddcc4, shopLightIntensity: 240, poster: "poster_jazz",
  },
  {
    id: "e_florist", side: "east", z0: -26, z1: -13.2, depth: 10.5, floors: 3, floorH: 3.15,
    facade: "brickWhite", trim: "cedar", fascia: "f_florist", blade: "b_florist", bladeY: 4.9,
    interior: "int_gallery", canopy: "awning_forest", balconies: true,
    shopLightColor: 0xf5f2eb, shopLightIntensity: 270,
  },
  {
    id: "e_ramen", side: "east", z0: -13, z1: -3.4, depth: 10, floors: 3, floorH: 3.05,
    facade: "stuccoWhite", trim: "darkWood", fascia: "f_ramen", blade: "b_ramen", bladeY: 4.7,
    interior: "int_ramen", canopy: "eaves_tile", noren: "n_ramen", koshi: true, pitchedRoof: true,
    shopLightColor: 0xf5dec0, shopLightIntensity: 300,
  },
  {
    id: "e_wagashi", side: "east", z0: -3.2, z1: 3.7, depth: 8.5, floors: 2, floorH: 3.0,
    facade: "stuccoWhite", trim: "cedar", fascia: "f_wagashi", blade: "b_wagashi", bladeY: 4.4,
    interior: "int_cafe", canopy: "eaves_tile", noren: "n_tea", pitchedRoof: true,
    shopLightColor: 0xf4e8d6, shopLightIntensity: 250,
  },
  // --- East Lantern Alley Opening: z = 3.8 .. 9.6 ---
  {
    id: "e_izakaya", side: "east", z0: 9.7, z1: 23.8, depth: 10, floors: 3, floorH: 3.1,
    facade: "brickWarm", trim: "darkWood", fascia: "f_izakaya", blade: "b_izakaya", bladeY: 5.0,
    interior: "int_ramen", canopy: "eaves_tile", noren: "n_sake", koshi: true, pitchedRoof: true,
    shopLightColor: 0xf2dab8, shopLightIntensity: 310,
  },
  {
    id: "e_tailor", side: "east", z0: 24, z1: 40, depth: 11.5, floors: 4, floorH: 3.25,
    facade: "tileCream", trim: "concrete", fascia: "f_tailor",
    interior: "int_books", canopy: "awning_burgundy", balconies: true,
    shopLightColor: 0xf3ece2, shopLightIntensity: 260, poster: "poster_art",
  },
];
