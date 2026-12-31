import { accounting } from "./accounting";
import { activity } from "./activity";
import { admin } from "./admin";
import { alerts } from "./alerts";
import { cheques } from "./cheques";
import { common } from "./common";
import { credits } from "./credits";
import { delivery } from "./delivery";
import { desktop } from "./desktop";
import { eta } from "./eta";
import { imports } from "./imports";
import { industry } from "./industry";
import { local } from "./local";
import { money } from "./money";
import { nav } from "./nav";
import { orders } from "./orders";
import { owner } from "./owner";
import { print } from "./print";
import { product } from "./product";
import { quotes } from "./quotes";
import { reports } from "./reports";
import { reps } from "./reps";
import { requests } from "./requests";
import { rfq } from "./rfq";
import { roles } from "./roles";
import { sales } from "./sales";

/** Arabic for each English text, gathered by area of the app. */
export const ar: Record<string, string> = { ...common, ...sales, ...imports, ...money, ...quotes, ...credits, ...cheques, ...orders, ...alerts, ...eta, ...product, ...rfq, ...reports, ...desktop, ...requests, ...reps, ...nav, ...delivery, ...print, ...accounting, ...admin, ...roles, ...activity, ...local, ...industry, ...owner };
