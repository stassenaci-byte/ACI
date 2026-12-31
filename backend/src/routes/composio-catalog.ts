import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { requireOwnerSession } from "../security/auth.js";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => v && typeof v === "object" && !Array.isArray(v) ? v as Obj : {};
const str = (v: unknown): string => typeof v === "string" ? v : "";
function itemsOf(v: unknown): unknown[] {
  const r=obj(v), d=obj(r.data);
  for (const a of [r.items,r.toolkits,r.results,d.items,d.toolkits,d.results,r.data]) if (Array.isArray(a)) return a;
  return [];
}
function cursorOf(v: unknown): string | null {
  const r=obj(v), d=obj(r.data), p=obj(r.pagination), dp=obj(d.pagination);
  return str(r.next_cursor)||str(d.next_cursor)||str(p.next_cursor)||str(dp.next_cursor)||null;
}
async function api(ctx: RouteContext, path: string): Promise<unknown> {
  const key=ctx.env.COMPOSIO_API_KEY?.trim();
  if(!key) throw new Error("Composio API key is not configured on this Worker.");
  const res=await ctx.fetchImpl("https://backend.composio.dev/api/v3.1"+path,{headers:{"x-api-key":key,"Accept":"application/json"}});
  if(!res.ok) throw new Error("Composio API HTTP "+res.status+": "+(await res.text()).slice(0,300));
  return res.json();
}
export async function handleListComposioPlugins(ctx: RouteContext): Promise<Response> {
  const auth=await requireOwnerSession(ctx.request,ctx.env); if(!auth.ok)return auth.response;
  try {
    const q=(ctx.url.searchParams.get("q")??"").slice(0,100), cat=(ctx.url.searchParams.get("category")??"").slice(0,80);
    const limit=Math.min(200,Math.max(1,Number(ctx.url.searchParams.get("limit")??100)||100));
    let sql="SELECT toolkit_slug,name,category,description,logo,auth_schemes_json,synced_at FROM composio_toolkits";
    const clauses:string[]=[]; const binds:unknown[]=[];
    if(q){clauses.push("(name LIKE ? OR toolkit_slug LIKE ? OR description LIKE ?)");binds.push("%"+q+"%","%"+q+"%","%"+q+"%");}
    if(cat){clauses.push("category = ?");binds.push(cat);}
    if(clauses.length)sql+=" WHERE "+clauses.join(" AND ");
    sql+=" ORDER BY name LIMIT ?";binds.push(limit);
    const result=await ctx.env.DB.prepare(sql).bind(...binds).all();
    const count=await ctx.env.DB.prepare("SELECT COUNT(*) AS count FROM composio_toolkits").first<{count:number}>();
    return jsonOk({plugins:result.results??[],total_cached:count?.count??0,connected_accounts_created:0});
  } catch(e){return jsonError(500,"PLUGIN_CATALOG_READ_FAILED",e instanceof Error?e.message:"Unable to read catalogue.");}
}
export async function handleSyncComposioPlugins(ctx: RouteContext): Promise<Response> {
  const auth=await requireOwnerSession(ctx.request,ctx.env); if(!auth.ok)return auth.response;
  if(!ctx.env.COMPOSIO_API_KEY?.trim())return jsonError(503,"COMPOSIO_NOT_CONFIGURED","COMPOSIO_API_KEY is not configured on this Worker.");
  let cursor:string|null=null,pages=0,synced=0; const now=Math.floor(Date.now()/1000);
  try {
    do {
      const qs=new URLSearchParams({limit:"1000"}); if(cursor)qs.set("cursor",cursor);
      const payload=await api(ctx,"/toolkits?"+qs.toString()); const list=itemsOf(payload);
      if(!list.length && pages===0)throw new Error("Composio returned an unrecognized or empty toolkit response; no catalogue rows changed.");
      for(const raw of list){
        const x=obj(raw),slug=str(x.slug)||str(x.toolkit_slug)||str(x.key); if(!slug)continue;
        await ctx.env.DB.prepare(`INSERT INTO composio_toolkits(toolkit_slug,name,category,description,logo,auth_schemes_json,metadata_json,synced_at)
          VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(toolkit_slug) DO UPDATE SET name=excluded.name,category=excluded.category,
          description=excluded.description,logo=excluded.logo,auth_schemes_json=excluded.auth_schemes_json,
          metadata_json=excluded.metadata_json,synced_at=excluded.synced_at`)
          .bind(slug,str(x.name)||slug,str(x.category)||null,str(x.description)||null,str(x.logo)||str(x.logo_url)||null,
            JSON.stringify(x.auth_schemes??x.auth_config??[]),JSON.stringify(x),now).run();
        synced++;
      }
      pages++; cursor=cursorOf(payload);
      if(pages>=100)throw new Error("Safety stop after 100 pages; inspect pagination and rerun sync.");
    } while(cursor);
    const total=await ctx.env.DB.prepare("SELECT COUNT(*) AS count FROM composio_toolkits").first<{count:number}>();
    return jsonOk({status:"synced",pages,toolkits_seen:synced,total_cached:total?.count??0,synced_at:now,
      account_connections_created:0,tool_execution_performed:false});
  } catch(e){return jsonError(502,"COMPOSIO_CATALOG_SYNC_FAILED",e instanceof Error?e.message:"Composio sync failed.");}
}
export async function handleGetComposioPlugin(ctx: RouteContext): Promise<Response> {
  const auth=await requireOwnerSession(ctx.request,ctx.env); if(!auth.ok)return auth.response;
  const slug=ctx.params.toolkitSlug??"";
  const plugin=await ctx.env.DB.prepare("SELECT * FROM composio_toolkits WHERE toolkit_slug = ?").bind(slug).first();
  if(!plugin)return jsonError(404,"PLUGIN_NOT_FOUND","Connector is not cached; sync the Composio catalogue first.");
  return jsonOk({plugin,actions:[],actions_catalogue_status:"not_imported_yet",connected:false});
}
