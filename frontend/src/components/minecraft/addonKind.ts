// Software que acepta plugins o mods desde el panel (pestaña Plugins/Mods)
export const ADDON_KIND: Record<string, "plugin" | "mod"> = {
  paper: "plugin", purpur: "plugin", folia: "plugin", spigot: "plugin", arclight: "plugin",
  fabric: "mod", quilt: "mod", forge: "mod", neoforge: "mod",
};
