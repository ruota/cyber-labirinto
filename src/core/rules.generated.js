// AUTO-GENERATED from rules/detection.json by scripts/build-rules.mjs. Do not edit.
export default {
  "version": 1,
  "uaPatterns": [
    {
      "id": "ua.curl",
      "re": "\\bcurl/\\d",
      "weight": 18
    },
    {
      "id": "ua.wget",
      "re": "\\bWget/\\d",
      "weight": 18
    },
    {
      "id": "ua.python",
      "re": "(?:python-requests|python-urllib|python-httpx|aiohttp|httpx)/[\\d.]+",
      "weight": 22
    },
    {
      "id": "ua.go",
      "re": "\\bGo-http-client/",
      "weight": 20
    },
    {
      "id": "ua.java",
      "re": "(?:Java/\\d|Apache-HttpClient|okhttp/|RestTemplate)",
      "weight": 20
    },
    {
      "id": "ua.node",
      "re": "(?:node-fetch|undici|axios/|got\\s?\\()",
      "weight": 20
    },
    {
      "id": "ua.ruby",
      "re": "(?:Ruby|Faraday|Mechanize|rest-client)",
      "weight": 18
    },
    {
      "id": "ua.php",
      "re": "(?:php/|GuzzleHttp|Symfony HttpClient|WordPress/)",
      "weight": 20
    },
    {
      "id": "ua.scrapy",
      "re": "\\bScrapy/",
      "weight": 35
    },
    {
      "id": "ua.headless",
      "re": "(?:HeadlessChrome|PhantomJS|SlimerJS|HtmlUnit|Selenium|WebDriver|Playwright|Puppeteer)",
      "weight": 28
    },
    {
      "id": "ua.http_lib",
      "re": "(?:libwww-perl|LWP::Simple|libcurl|HTTPie|PostmanRuntime|insomnia|WinHttp|PowerShell)",
      "weight": 20
    },
    {
      "id": "ua.scanner",
      "re": "(?i)(?:masscan|nmap|Nikto|sqlmap|nuclei|zgrab|WPScan|dirbuster|gobuster|ffuf|feroxbuster|httpx-toolkit|whatweb|acunetix|nessus|openvas|dirb)",
      "weight": 45
    },
    {
      "id": "ua.ai_crawler",
      "re": "(?i)(?:gptbot|chatgpt-user|oai-searchbot|claudebot|claude-web|anthropic-ai|ccbot|bytespider|perplexitybot|amazonbot|meta-externalagent|applebot-extended|cohere-ai|diffbot|imagesiftbot|youbot|timpibot|duckassistbot|googleother|omgilibot|omgili)",
      "weight": 25
    },
    {
      "id": "ua.generic_bot",
      "re": "(?i)(?:bot|crawler|spider|scraper|slurp|archiver|fetcher|monitor)\\b",
      "weight": 10
    }
  ],
  "goodBots": "(?i)(?:googlebot|google-inspectiontool|storebot-google|bingbot|bingpreview|duckduckbot|slurp|yandexbot|baiduspider|applebot(?!-extended)|sogou|exabot|facebot|facebookexternalhit|twitterbot|linkedinbot|slackbot|discordbot|telegrambot|whatsapp|uptimerobot|pingdom|statuscake|betteruptime|site24x7|datadog|newrelic)",
  "pathPatterns": [
    {
      "id": "path.env",
      "re": "(?:^|/)\\.env(?:$|\\.|/)",
      "weight": 45
    },
    {
      "id": "path.git",
      "re": "(?:^|/)\\.git(?:/|$)",
      "weight": 45
    },
    {
      "id": "path.wp",
      "re": "(?:^|/)(?:wp-login\\.php|wp-admin|wp-content|wp-includes|xmlrpc\\.php|wp-json/wp/v2/users|wp-config\\.php(?:\\.bak)?)",
      "weight": 35
    },
    {
      "id": "path.phpmyadmin",
      "re": "(?:^|/)(?:phpmyadmin|pma|adminer|mysqladmin|myadmin)(?:/|$)",
      "weight": 35
    },
    {
      "id": "path.backup",
      "re": "(?:^|/)(?:backup|backups|dump|db|database|site|www|wwwroot|html|public_html|full)[^/]*\\.(?:zip|tar\\.gz|tgz|tar|sql|sql\\.gz|rar|7z|bak)$",
      "weight": 40
    },
    {
      "id": "path.config",
      "re": "(?:^|/)(?:config|configuration|settings|credentials|secrets|params|wp-config|database|db|mail|smtp)\\.(?:json|yml|yaml|xml|php|bak|old|txt|ini|env|dist)$",
      "weight": 30
    },
    {
      "id": "path.actuator",
      "re": "(?:^|/)(?:actuator|jolokia|solr|druid|kibana|_cat|_cluster|_nodes|server-status|server-info|phpinfo\\.php|info\\.php|cgi-bin|boaform|HNAP1|GponForm|vendor/phpunit|_ignition|telescope|__debug__|_profiler|debug/default|console)(?:/|$)",
      "weight": 35
    },
    {
      "id": "path.secretfiles",
      "re": "(?:^|/)(?:\\.aws|\\.ssh|\\.htpasswd|\\.htaccess|\\.DS_Store|\\.svn|\\.hg|\\.bzr|id_rsa|id_ed25519|docker-compose\\.ya?ml|Dockerfile|\\.dockerignore|\\.npmrc|\\.git-credentials|\\.bash_history|\\.zsh_history|\\.viminfo|\\.idea|\\.vscode)(?:/|$)",
      "weight": 35
    },
    {
      "id": "path.traversal",
      "re": "(?:\\.\\./|%2e%2e(?:/|%2f)|(?:^|/)(?:etc/passwd|proc/self|win\\.ini|boot\\.ini))",
      "weight": 50
    },
    {
      "id": "path.injection",
      "re": "(?:union(?:\\s|%20|\\+)+select|<\\s*script|%3cscript|javascript:|%24%7bjndi:|\\$\\{jndi:|\\{\\{.*?\\}\\}|/\\*!\\d{4,})",
      "weight": 45
    },
    {
      "id": "path.shell",
      "re": "(?:;|%3b|\\|)(?:\\s|%20|\\+)*(?:cat|ls|id|whoami|wget|curl|nc|bash|sh|uname|env)\\b",
      "weight": 45
    },
    {
      "id": "path.probe",
      "re": "(?:^|/)(?:admin|administrator|login|signin|sign-in|dashboard|manage|manager|portal|console|swagger|swagger-ui|api-docs|openapi\\.json|graphql|graphiql)(?:/|$|\\.)",
      "weight": 6
    }
  ],
  "weights": {
    "uaMissing": 12,
    "browserNoAcceptLanguage": 10,
    "browserAcceptStar": 8,
    "browserNoSecFetch": 10,
    "browserNoAcceptEncoding": 6,
    "noCookies": 5,
    "fakeGoodBot": 40,
    "honeytoken": 80,
    "credentialReuse": 150,
    "pathSecondMatch": 5,
    "velocity": {
      "windowMs": 10000,
      "free": 10,
      "perExtra": 4,
      "max": 40
    },
    "regularity": {
      "minSamples": 5,
      "cvBelow": 0.18,
      "weight": 12
    },
    "notFound": {
      "minSamples": 5,
      "ratioAbove": 0.5,
      "weight": 15
    },
    "pathDiversity": {
      "window": 20,
      "distinctAbove": 15,
      "weight": 10
    }
  },
  "presets": {
    "gentle": {
      "suspect": 35,
      "tarpit": 75,
      "block": 150,
      "halfLifeMs": 900000,
      "blockBaseMs": 600000,
      "blockMaxMs": 86400000
    },
    "balanced": {
      "suspect": 20,
      "tarpit": 45,
      "block": 90,
      "halfLifeMs": 600000,
      "blockBaseMs": 900000,
      "blockMaxMs": 86400000
    },
    "strict": {
      "suspect": 12,
      "tarpit": 30,
      "block": 65,
      "halfLifeMs": 1200000,
      "blockBaseMs": 1800000,
      "blockMaxMs": 86400000
    },
    "paranoid": {
      "suspect": 8,
      "tarpit": 20,
      "block": 45,
      "halfLifeMs": 1800000,
      "blockBaseMs": 3600000,
      "blockMaxMs": 86400000
    }
  },
  "honeytoken": {
    "prefix": "clh_",
    "trapPrefix": "/__cl/"
  }
};
