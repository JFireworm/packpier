import { activate as sign } from "../../Resources/BundledPlugins/p-sign/index.js";
import signStyle from "../../Resources/BundledPlugins/p-sign/style.css";
import { activate as prism } from "../../Plugins/Prism/renderer.js";
import { activate as background } from "../../Plugins/CustomBackground/src/index.js";
import backgroundStyle from "../../Plugins/CustomBackground/src/style.css";

export const pSign = { activate: sign, css: signStyle };
export const prismEffect = { activate: prism };
export const customBackground = { activate: background, css: backgroundStyle };
