import Config from "@stores/config";
import {AddonList} from "./managers";
export default new AddonList("theme", Config.get("themesPath"));
