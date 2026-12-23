import type { Language } from "../index";
import * as app from "./app";
import * as dockPanel from "./dockPanel";
import * as graphView from "./graphView";
import * as quickModal from "./quickModal";
import * as wikilink from "./wikilink";
import * as settingsModal from "./settingsModal";
import * as settingsLib from "./settingsLib";
import * as markdownPreview from "./markdownPreview";
import * as editorMisc from "./editorMisc";
import * as sync from "./sync";
import * as features from "./features";
import * as productivity from "./productivity";

const modules = [app, dockPanel, graphView, quickModal, wikilink, settingsModal, settingsLib, markdownPreview, editorMisc, sync, features, productivity];

export const locales: Record<Language, Record<string, string>> = {
  en: Object.assign({}, ...modules.map((m) => m.en)),
  pt: Object.assign({}, ...modules.map((m) => m.pt)),
};
