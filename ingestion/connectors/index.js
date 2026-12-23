import { fetchFredBrentCrude } from './fred_brent_crude.js';
import { fetchFrankfurterUsdInr } from './frankfurter_usd_inr.js';
import { fetchOpenErUsdInr } from './open_er_usd_inr.js';
import { fetchFawazUsdInr } from './fawaz_usd_inr.js';
import { fetchBhavDekhoPrices } from './bhavdekho_india_prices.js';
import { fetchOsrmCorridorRoutes } from './osrm_corridor_routes.js';
import { fetchOpenMeteoCorridorWeather } from './openmeteo_corridor_weather.js';
import { fetchWorldBankIndiaMacro } from './worldbank_india_macro.js';
import { fetchGoogleNewsIndiaFreightRss } from './google_news_india_freight_rss.js';
import { fetchPibIndiaRss } from './pib_india_rss.js';
import { fetchOgdIndiaDiesel } from './ogd_india_diesel.js';
import { fetchOgdIndiaMandi } from './ogd_india_mandi.js';
import { fetchNhaiFastagPolicy } from './nhai_fastag_policy.js';
import { fetchVahanCvSales } from './vahan_cv_sales.js';
import { fetchGatedIndianFtlLanes } from './gated_indian_ftl_lanes.js';

export const CONNECTOR_MAP = {
  fred_brent_crude: fetchFredBrentCrude,
  frankfurter_usd_inr: fetchFrankfurterUsdInr,
  open_er_usd_inr: fetchOpenErUsdInr,
  fawaz_usd_inr: fetchFawazUsdInr,
  bhavdekho_india_prices: fetchBhavDekhoPrices,
  osrm_corridor_routes: fetchOsrmCorridorRoutes,
  openmeteo_corridor_weather: fetchOpenMeteoCorridorWeather,
  worldbank_india_macro: fetchWorldBankIndiaMacro,
  google_news_india_freight_rss: fetchGoogleNewsIndiaFreightRss,
  pib_india_rss: fetchPibIndiaRss,
  ogd_india_diesel: fetchOgdIndiaDiesel,
  ogd_india_mandi: fetchOgdIndiaMandi,
  nhai_fastag_policy: fetchNhaiFastagPolicy,
  vahan_cv_sales: fetchVahanCvSales,
  gated_indian_ftl_lanes: fetchGatedIndianFtlLanes,
};
