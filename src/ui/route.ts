export type Route = "viewer" | "verification" | "channel";

export function resolveRoute(pathname: string, base: string): Route {
  const path = pathname.replace(/\/$/, "");
  const prefix = base.replace(/\/$/, "");
  if (path === `${prefix}/verification`) return "verification";
  if (path === `${prefix}/channel`) return "channel";
  return "viewer";
}
