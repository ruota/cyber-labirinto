-- Cyber Labirinto — OpenResty / lua-nginx-module integration example.
--
-- This is a self-contained Lua port of the core idea for deployments that
-- prefer to stay entirely inside Nginx:
--   * cheap scoring from user-agent, path probes, honeytoken credentials;
--   * tarpit: paced slow-drip response with ngx.sleep() (no busy loop, one
--     lightweight coroutine per trapped request);
--   * block: shared-dict counter -> 429 with Retry-After.
--
-- It intentionally does NOT try to replicate the whole Node/Python labyrinth.
-- For the full fake SaaS (invoices, API, sitemap chains, ...) use the Node
-- reverse proxy behind Nginx instead: see nginx.conf.example.
--
-- Usage (nginx.conf):
--   lua_shared_dict cyber_labirinto 10m;
--   init_by_lua_block { require("cyber-labirinto").init({ preset = "balanced" }) }
--   server {
--     location / {
--       access_by_lua_block { require("cyber-labirinto").access() }
--       proxy_pass http://app_backend;
--     }
--   }

local _M = {}

local presets = {
  gentle   = { tarpit = 75, block = 150 },
  balanced = { tarpit = 45, block = 90 },
  strict   = { tarpit = 30, block = 65 },
  paranoid = { tarpit = 20, block = 45 },
}

local config = { preset = "balanced", trap_prefix = "/__cl/", block_after = 3, block_seconds = 900 }

local ua_rules = {
  { "curl/", 18 }, { "Wget/", 18 }, { "python-requests", 22 }, { "python-urllib", 22 },
  { "aiohttp", 22 }, { "httpx", 22 }, { "Go-http-client", 20 }, { "Java/", 20 },
  { "Apache-HttpClient", 20 }, { "okhttp/", 20 }, { "node-fetch", 20 }, { "undici", 20 },
  { "axios/", 20 }, { "Scrapy/", 35 }, { "HeadlessChrome", 28 }, { "PhantomJS", 28 },
  { "Selenium", 28 }, { "Playwright", 28 }, { "Puppeteer", 28 }, { "libwww-perl", 20 },
  { "PostmanRuntime", 20 }, { "WinHttp", 20 }, { "PowerShell", 20 }, { "masscan", 45 },
  { "sqlmap", 45 }, { "nikto", 45 }, { "nuclei", 45 }, { "gobuster", 45 }, { "ffuf", 45 },
  -- AI crawlers (same signal as rules/detection.json ua.ai_crawler)
  { "gptbot", 25 }, { "chatgpt-user", 25 }, { "oai-searchbot", 25 }, { "claudebot", 25 },
  { "claude-web", 25 }, { "anthropic-ai", 25 }, { "ccbot", 25 }, { "bytespider", 25 },
  { "perplexitybot", 25 }, { "amazonbot", 25 }, { "meta-externalagent", 25 },
  { "applebot-extended", 25 }, { "cohere-ai", 25 }, { "diffbot", 25 }, { "imagesiftbot", 25 },
}

local path_rules = {
  { "%.env", 45, true }, { "/%.git", 45, true }, { "wp%-login", 35, true },
  { "xmlrpc%.php", 35, true }, { "phpmyadmin", 35, true }, { "adminer", 35, true },
  { "backup.*%.(zip|sql|tar%.gz|tgz|bak)$", 40, true }, { "config%.(json|yml|yaml|php|bak|old)$", 30, true },
  { "actuator", 35, true }, { "server%-status", 35, true }, { "cgi%-bin", 35, true },
  { "%.%.%/", 50, true }, { "etc/passwd", 50, true }, { "union.*select", 45, true },
  { "<script", 45, true }, { "%$%{jndi:", 45, true }, { "%.aws", 35, true }, { "%.ssh", 35, true },
  { "/admin", 6, false }, { "/login", 6, false }, { "/api", 6, false }, { "/graphql", 6, false },
}

local good_bots = { "googlebot", "bingbot", "duckduckbot", "yandexbot", "baiduspider", "applebot", "uptimerobot", "pingdom" }

local function contains_any(haystack, needles)
  for _, n in ipairs(needles) do
    if string.find(haystack, n, 1, true) then return true end
  end
  return false
end

local function score_request()
  local ua = ngx.var.http_user_agent or ""
  local uri = ngx.var.uri or "/"
  local args = ngx.var.args or ""
  local score, reasons = 0, {}

  -- honeytoken credentials anywhere a client would send them
  local auth = ngx.var.http_authorization or ""
  local cookie = ngx.var.http_cookie or ""
  local apikey = ngx.var.http_x_api_key or ""
  local scan = uri .. "?" .. args .. " " .. auth .. " " .. cookie .. " " .. apikey
  if string.find(scan, "clh_[%w_][%w_][%w_][%w_][%w_][%w_]+") then
    return 150, { "credential.reuse" }
  end

  if string.sub(uri, 1, #config.trap_prefix) == config.trap_prefix then
    return 80, { "honeytoken.trap" }
  end

  local lower = string.lower(uri)
  local path_max, path_hits = 0, 0
  for _, rule in ipairs(path_rules) do
    if string.find(lower, rule[1]) then
      path_hits = path_hits + 1
      if rule[2] > path_max then path_max = rule[2] end
    end
  end
  if path_max > 0 then
    score = score + path_max
    table.insert(reasons, "path")
    if path_hits > 1 then score = score + 5 end
  end

  local lower_ua = string.lower(ua)
  local is_good = false
  for _, g in ipairs(good_bots) do
    if string.find(lower_ua, g, 1, true) then is_good = true break end
  end
  -- Declared good bots are allowed unless they probe known-sensitive paths.
  if is_good and path_max < 30 then return 0, { "goodbot" } end

  if ua == "" then
    score = score + 12
    table.insert(reasons, "ua.missing")
  else
    local ua_max = 0
    for _, rule in ipairs(ua_rules) do
      if string.find(lower_ua, string.lower(rule[1]), 1, true) and rule[2] > ua_max then ua_max = rule[2] end
    end
    if ua_max > 0 then score = score + ua_max table.insert(reasons, "ua") end
    if string.find(ua, "Mozilla/%d") then
      if not ngx.var.http_accept_language then score = score + 10 table.insert(reasons, "no.accept-language") end
      local accept = ngx.var.http_accept or ""
      if accept == "" or accept == "*/*" then score = score + 8 table.insert(reasons, "accept.star") end
      if not ngx.var.http_sec_fetch_mode and not ngx.var.http_sec_fetch_site then score = score + 10 table.insert(reasons, "no.sec-fetch") end
      if not ngx.var.http_accept_encoding then score = score + 6 table.insert(reasons, "no.accept-encoding") end
    end
  end

  if cookie == "" then score = score + 5 table.insert(reasons, "no.cookies") end
  return score, reasons
end

local maze_html = [[<!doctype html><html><head><meta charset="utf-8"><title>Checking your browser</title>
<style>body{font:14px system-ui,sans-serif;background:#f4f6f9;color:#1f2933;max-width:420px;margin:80px auto}
.card{background:#fff;border:1px solid #e4e7eb;border-radius:8px;padding:24px}.muted{color:#7b8794;font-size:12px}</style>
</head><body><div class="card"><h1>Checking your browser</h1>
<p class="muted">Verifying your connection before granting access.</p>
<p>Verifying browser&hellip; <span id="pc">7%</span></p>
<p class="muted">Ray ID: __RAY__</p>
<noscript><meta http-equiv="refresh" content="2"></noscript>
<script>var p=document.getElementById('pc'),n=7;setInterval(function(){n=(n+3)%97;p.textContent=n+'%'},1800)</script>
</div></body></html>]]

local function tarpit(score)
  local dict = ngx.shared.cyber_labirinto
  local ip = ngx.var.remote_addr or "unknown"
  if dict then
    local key = "hits:" .. ip
    local hits = dict:incr(key, 1, 0, 3600)
    local blocked_until = dict:get("block:" .. ip)
    if blocked_until then
      if blocked_until > ngx.now() then
        ngx.header["Retry-After"] = tostring(math.ceil(blocked_until - ngx.now()))
        ngx.status = 429
        ngx.header["Content-Type"] = "text/plain"
        ngx.say("Too Many Requests")
        return ngx.exit(429)
      end
      -- The previous block window expired: give the client a fresh strike count.
      dict:set(key, 0, 3600)
      hits = 1
    end
    if hits and hits >= config.block_after then
      dict:set("block:" .. ip, ngx.now() + config.block_seconds, config.block_seconds)
      ngx.header["Retry-After"] = tostring(config.block_seconds)
      ngx.status = 429
      ngx.header["Content-Type"] = "text/plain"
      ngx.say("Too Many Requests")
      return ngx.exit(429)
    end
  end

  local ray = string.format("%x%x", math.random(0, 0xffffffff), math.random(0, 0xffffffff))
  local page = string.gsub(maze_html, "__RAY__", function() return ray end)
  ngx.status = 200
  ngx.header["Content-Type"] = "text/html; charset=utf-8"
  ngx.header["Cache-Control"] = "no-store, no-cache, must-revalidate, private"
  ngx.header["X-Robots-Tag"] = "noindex, nofollow, noarchive, nosnippet"
  ngx.header["X-Content-Type-Options"] = "nosniff"
  ngx.header["Content-Length"] = nil
  ngx.flush(true)

  -- Slow-drip: ~256 bytes every 300 ms. ngx.sleep yields the coroutine, so an
  -- idle connection costs no CPU. Cap total duration (nginx worker can abort).
  local chunk = 256
  local delay = 0.3
  local max_seconds = 300
  local started = ngx.now()
  local i = 1
  while i <= #page and (ngx.now() - started) < max_seconds do
    local piece = string.sub(page, i, i + chunk - 1)
    ngx.print(piece)
    ngx.flush(true)
    i = i + chunk
    ngx.sleep(delay)
  end
  return ngx.exit(ngx.HTTP_OK)
end

function _M.init(opts)
  opts = opts or {}
  if opts.preset and presets[opts.preset] then
    config.preset = opts.preset
    config.tarpit = presets[opts.preset].tarpit
    config.block = presets[opts.preset].block
  end
  config.tarpit = opts.tarpit or config.tarpit or presets[config.preset].tarpit
  config.block = opts.block or config.block or presets[config.preset].block
  config.trap_prefix = opts.trap_prefix or config.trap_prefix
  config.block_after = opts.block_after or config.block_after
  config.block_seconds = opts.block_seconds or config.block_seconds
  math.randomseed(ngx.now() * 1000000)
end

function _M.access()
  local score = score_request()
  if score >= config.tarpit then
    return tarpit(score)
  end
end

return _M
