import { activate as sign } from "../../Resources/BundledPlugins/p-sign/index.js";
import signStyle from "../../Resources/BundledPlugins/p-sign/style.css";
import { activate as prism } from "../../Plugins/Prism/renderer.js";
import { activate as background } from "../../Plugins/CustomBackground/src/index.js";
import backgroundStyle from "../../Plugins/CustomBackground/src/style.css";
import { layout } from "./adaptive-layout.js";

const adapt = activate => context => activate({ ...context, layout });
export const pSign = { activate: adapt(sign), css: signStyle };
export const prismEffect = { activate: adapt(prism) };
export const customBackground = { activate: adapt(background), css: backgroundStyle };
