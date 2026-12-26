import "gen-interface-jp/400.css";
import "gen-interface-jp/700.css";
import "gen-interface-jp/display-700.css";
import "@fontsource/fraunces/700.css";
import "./eliss-mono.css";
import { render } from "@solidjs/web";
import { App } from "./App";

const root = document.getElementById("root");
if (!root) throw new Error("#root がありません");

render(() => <App />, root);
