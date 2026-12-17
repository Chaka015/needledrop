// The profile's three looks. Each is a set of CSS variables in globals.css
// (.zp-root[data-skin=...]); the owner picks one, visitors can try them.
export const PROFILE_SKINS = [
  { id: "shop", label: "Shop", dot: "#FFFFFF" },
  { id: "night", label: "Night shift", dot: "#202329" },
  { id: "sale", label: "Sale bin", dot: "#FFE14D" },
] as const;

export type ProfileSkinId = (typeof PROFILE_SKINS)[number]["id"];

export function profileSkin(raw: string | null | undefined): ProfileSkinId {
  return PROFILE_SKINS.some((s) => s.id === raw) ? (raw as ProfileSkinId) : "shop";
}
