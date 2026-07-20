self.__SERVER_FILES_MANIFEST={
  "version": 1,
  "config": {
    "env": {},
    "typescript": {
      "ignoreBuildErrors": false
    },
    "typedRoutes": false,
    "distDir": ".next-prodtest",
    "cleanDistDir": true,
    "assetPrefix": "",
    "cacheMaxMemorySize": 52428800,
    "configOrigin": "next.config.ts",
    "useFileSystemPublicRoutes": true,
    "generateEtags": true,
    "pageExtensions": [
      "ts",
      "tsx",
      "js",
      "jsx",
      "md",
      "mdx"
    ],
    "instrumentationClientInject": [],
    "poweredByHeader": false,
    "compress": true,
    "images": {
      "deviceSizes": [
        640,
        750,
        828,
        1080,
        1200,
        1920,
        2048,
        3840
      ],
      "imageSizes": [
        16,
        32,
        48,
        64,
        96,
        128,
        256,
        384,
        512,
        600,
        1024
      ],
      "path": "https://assets.luaegis.net/_s/image",
      "loader": "default",
      "loaderFile": "",
      "domains": [],
      "disableStaticImages": false,
      "minimumCacheTTL": 2678400,
      "formats": [
        "image/avif",
        "image/webp"
      ],
      "maximumRedirects": 3,
      "maximumResponseBody": 50000000,
      "dangerouslyAllowLocalIP": false,
      "dangerouslyAllowSVG": false,
      "contentSecurityPolicy": "script-src 'none'; frame-src 'none'; sandbox;",
      "contentDispositionType": "attachment",
      "localPatterns": [
        {
          "pathname": "**",
          "search": ""
        }
      ],
      "remotePatterns": [
        {
          "protocol": "https",
          "hostname": "cdn.discordapp.com"
        },
        {
          "protocol": "https",
          "hostname": "assets.luaegis.net"
        },
        {
          "protocol": "https",
          "hostname": "**.rbxcdn.com"
        },
        {
          "protocol": "https",
          "hostname": "thumbnails.roblox.com"
        }
      ],
      "qualities": [
        75
      ],
      "unoptimized": false,
      "customCacheHandler": false
    },
    "devIndicators": {
      "position": "bottom-left"
    },
    "onDemandEntries": {
      "maxInactiveAge": 60000,
      "pagesBufferLength": 5
    },
    "basePath": "",
    "sassOptions": {},
    "trailingSlash": false,
    "i18n": null,
    "productionBrowserSourceMaps": false,
    "excludeDefaultMomentLocales": true,
    "reactProductionProfiling": false,
    "reactStrictMode": null,
    "reactMaxHeadersLength": 6000,
    "httpAgentOptions": {
      "keepAlive": true
    },
    "logging": {
      "serverFunctions": true,
      "browserToTerminal": "warn"
    },
    "compiler": {
      "removeConsole": {
        "exclude": [
          "error"
        ]
      }
    },
    "expireTime": 31536000,
    "staticPageGenerationTimeout": 60,
    "modularizeImports": {
      "@mui/icons-material": {
        "transform": "@mui/icons-material/{{member}}"
      },
      "lodash": {
        "transform": "lodash/{{member}}"
      }
    },
    "outputFileTracingRoot": "/Users/hillaryabigail/Downloads/lua-aegis-stack/lua-aegis",
    "allowedDevOrigins": [
      "192.168.1.5"
    ],
    "enablePrerenderSourceMaps": true,
    "cacheComponents": true,
    "cacheLife": {
      "default": {
        "stale": 300,
        "revalidate": 900,
        "expire": 4294967294
      },
      "seconds": {
        "stale": 30,
        "revalidate": 1,
        "expire": 60
      },
      "minutes": {
        "stale": 300,
        "revalidate": 60,
        "expire": 3600
      },
      "hours": {
        "stale": 300,
        "revalidate": 3600,
        "expire": 86400
      },
      "days": {
        "stale": 300,
        "revalidate": 86400,
        "expire": 604800
      },
      "weeks": {
        "stale": 300,
        "revalidate": 604800,
        "expire": 2592000
      },
      "max": {
        "stale": 300,
        "revalidate": 2592000,
        "expire": 31536000
      }
    },
    "cacheHandlers": {},
    "experimental": {
      "appNewScrollHandler": false,
      "coldCacheBadge": false,
      "useSkewCookie": false,
      "cssChunking": true,
      "multiZoneDraftMode": false,
      "appNavFailHandling": false,
      "prerenderEarlyExit": true,
      "serverMinification": true,
      "linkNoTouchStart": false,
      "caseSensitiveRoutes": false,
      "cachedNavigations": true,
      "dynamicOnHover": false,
      "useOffline": false,
      "varyParams": true,
      "optimisticRouting": true,
      "instrumentationClientRouterTransitionEvents": false,
      "prefetchInlining": {
        "maxSize": 2048,
        "maxBundleSize": 10240
      },
      "preloadEntriesOnStart": true,
      "clientRouterFilter": true,
      "clientRouterFilterRedirects": false,
      "fetchCacheKeyPrefix": "",
      "proxyPrefetch": "flexible",
      "optimisticClientCache": true,
      "manualClientBasePath": false,
      "cpus": 9,
      "memoryBasedWorkersCount": false,
      "imgOptConcurrency": null,
      "imgOptOperationCache": null,
      "imgOptTimeoutInSeconds": 7,
      "imgOptMaxInputPixels": 268402689,
      "imgOptSequentialRead": null,
      "imgOptSkipMetadata": null,
      "isrFlushToDisk": true,
      "workerThreads": false,
      "optimizeCss": false,
      "nextScriptWorkers": false,
      "scrollRestoration": false,
      "externalDir": false,
      "disableOptimizedLoading": false,
      "gzipSize": true,
      "craCompat": false,
      "esmExternals": true,
      "fullySpecified": false,
      "swcTraceProfiling": false,
      "forceSwcTransforms": false,
      "largePageDataBytes": 128000,
      "typedEnv": false,
      "parallelServerCompiles": false,
      "parallelServerBuildTraces": false,
      "ppr": true,
      "authInterrupts": false,
      "webpackMemoryOptimizations": false,
      "optimizeServerReact": true,
      "strictRouteTypes": false,
      "viewTransition": false,
      "removeUncaughtErrorAndRejectionListeners": false,
      "validateRSCRequestHeaders": true,
      "staleTimes": {
        "dynamic": 0,
        "static": 300
      },
      "reactDebugChannel": true,
      "serverComponentsHmrCache": true,
      "staticGenerationMaxConcurrency": 8,
      "staticGenerationMinPagesPerWorker": 25,
      "transitionIndicator": false,
      "gestureTransition": false,
      "inlineCss": false,
      "useCache": true,
      "globalNotFound": false,
      "browserDebugInfoInTerminal": "warn",
      "lockDistDir": true,
      "proxyClientMaxBodySize": 10485760,
      "hideLogsAfterAbort": false,
      "mcpServer": true,
      "turbopackFileSystemCacheForDev": true,
      "turbopackFileSystemCacheForBuild": false,
      "turbopackInferModuleSideEffects": true,
      "turbopackPluginRuntimeStrategy": "childProcesses",
      "serverActions": {
        "allowedOrigins": [
          "localhost:3000",
          "192.168.1.5:3000"
        ]
      },
      "appShells": true,
      "turbopackMemoryEvictionMode": "full",
      "optimizePackageImports": [
        "lucide-react",
        "date-fns",
        "lodash-es",
        "ramda",
        "antd",
        "react-bootstrap",
        "ahooks",
        "@ant-design/icons",
        "@headlessui/react",
        "@headlessui-float/react",
        "@heroicons/react/20/solid",
        "@heroicons/react/24/solid",
        "@heroicons/react/24/outline",
        "@visx/visx",
        "@tremor/react",
        "rxjs",
        "@mui/material",
        "@mui/icons-material",
        "recharts",
        "react-use",
        "effect",
        "@effect/schema",
        "@effect/platform",
        "@effect/platform-node",
        "@effect/platform-browser",
        "@effect/platform-bun",
        "@effect/sql",
        "@effect/sql-mssql",
        "@effect/sql-mysql2",
        "@effect/sql-pg",
        "@effect/sql-sqlite-node",
        "@effect/sql-sqlite-bun",
        "@effect/sql-sqlite-wasm",
        "@effect/sql-sqlite-react-native",
        "@effect/rpc",
        "@effect/rpc-http",
        "@effect/typeclass",
        "@effect/experimental",
        "@effect/opentelemetry",
        "@material-ui/core",
        "@material-ui/icons",
        "@tabler/icons-react",
        "mui-core",
        "react-icons/ai",
        "react-icons/bi",
        "react-icons/bs",
        "react-icons/cg",
        "react-icons/ci",
        "react-icons/di",
        "react-icons/fa",
        "react-icons/fa6",
        "react-icons/fc",
        "react-icons/fi",
        "react-icons/gi",
        "react-icons/go",
        "react-icons/gr",
        "react-icons/hi",
        "react-icons/hi2",
        "react-icons/im",
        "react-icons/io",
        "react-icons/io5",
        "react-icons/lia",
        "react-icons/lib",
        "react-icons/lu",
        "react-icons/md",
        "react-icons/pi",
        "react-icons/ri",
        "react-icons/rx",
        "react-icons/si",
        "react-icons/sl",
        "react-icons/tb",
        "react-icons/tfi",
        "react-icons/ti",
        "react-icons/vsc",
        "react-icons/wi"
      ],
      "useCacheTimeout": 54,
      "instantInsights": {
        "validationLevel": "warning"
      },
      "trustHostHeader": false,
      "isExperimentalCompile": false
    },
    "htmlLimitedBots": "[\\w-]+-Google|Google-[\\w-]+|Chrome-Lighthouse|Slurp|DuckDuckBot|baiduspider|yandex|sogou|bitlybot|tumblr|vkShare|quora link preview|redditbot|ia_archiver|Bingbot|BingPreview|applebot|facebookexternalhit|facebookcatalog|Twitterbot|LinkedInBot|Slackbot|Discordbot|WhatsApp|SkypeUriPreview|Yeti|googleweblight",
    "bundlePagesRouterDependencies": false,
    "configFileName": "next.config.ts",
    "partialPrefetching": true,
    "agentRules": false,
    "turbopack": {
      "root": "/Users/hillaryabigail/Downloads/lua-aegis-stack/lua-aegis",
      "rules": {
        "{*,next-mdx-rule}": [
          {
            "loaders": [
              {
                "loader": "/Users/hillaryabigail/Downloads/lua-aegis-stack/lua-aegis/node_modules/@next/mdx/mdx-js-loader.js",
                "options": {
                  "providerImportSource": "next-mdx-import-source-file",
                  "remarkPlugins": [
                    [
                      "remark-frontmatter",
                      {
                        "type": "yaml",
                        "marker": "-"
                      }
                    ],
                    [
                      "remark-mdx-frontmatter",
                      {
                        "name": "frontmatter"
                      }
                    ],
                    [
                      "remark-gfm",
                      {}
                    ]
                  ],
                  "rehypePlugins": [
                    [
                      "rehype-slug",
                      {}
                    ]
                  ]
                }
              }
            ],
            "as": "*.tsx",
            "condition": {
              "path": {}
            }
          }
        ]
      },
      "resolveAlias": {
        "next-mdx-import-source-file": "@vercel/turbopack-next/mdx-import-source"
      }
    },
    "serverExternalPackages": [
      "web-tree-sitter",
      "tree-sitter-luau"
    ],
    "outputFileTracingIncludes": {
      "/api/v3/projects/[project_uuid]/scripts/[script_uuid]/loader": [
        "./core/loader/loader.template.lua"
      ],
      "/api/v3/projects/[project_uuid]/scripts": [
        "./core/loader/branding.lua",
        "./node_modules/web-tree-sitter/web-tree-sitter.wasm",
        "./node_modules/tree-sitter-luau/tree-sitter-luau.wasm"
      ],
      "/api/v3/projects/[project_uuid]/scripts/[script_uuid]": [
        "./core/loader/branding.lua",
        "./node_modules/web-tree-sitter/web-tree-sitter.wasm",
        "./node_modules/tree-sitter-luau/tree-sitter-luau.wasm"
      ],
      "/scripts/v4/req/luaegisinit.luau": [
        "./core/loader/loader.template.lua",
        "./core/loader/loader.obfuscated.luau"
      ],
      "/docs/raw/[[...slug]]": [
        "./app/(docs)/docs/**/page.mdx"
      ]
    },
    "repoRoot": "/Users/hillaryabigail",
    "distDirRoot": ".next-prodtest",
    "_originalRewrites": {
      "beforeFiles": [
        {
          "source": "/assets/f21debf9-4850-5232-b063-65ce6f519e75/8bb30d20-8d90-5282-a61a-592cc605f993.jpeg",
          "destination": "/assets/_error/bg.jpeg"
        },
        {
          "source": "/assets/db1c8032-5e14-544c-8590-bb4aad528584/be5d152d-8f6e-55d4-af8d-067265773397.png",
          "destination": "/assets/accounts/banner.expiry.png"
        },
        {
          "source": "/assets/7f10e244-de21-5116-bd66-f1dd5dcff802/template/c4030877-3182-5ef0-b412-a384bf8735af.png",
          "destination": "/assets/avatar/template/1.png"
        },
        {
          "source": "/assets/7f10e244-de21-5116-bd66-f1dd5dcff802/template/dfd7520a-877a-584f-9915-06b75c9f7c83.png",
          "destination": "/assets/avatar/template/2.png"
        },
        {
          "source": "/assets/7f10e244-de21-5116-bd66-f1dd5dcff802/template/7016c582-00f8-5603-aa57-f9971f933880.png",
          "destination": "/assets/avatar/template/3.png"
        },
        {
          "source": "/assets/7f10e244-de21-5116-bd66-f1dd5dcff802/template/edb93420-e806-55fc-ab4d-908b40e6b4eb.png",
          "destination": "/assets/avatar/template/4.png"
        },
        {
          "source": "/assets/7f10e244-de21-5116-bd66-f1dd5dcff802/template/7a244df1-3680-5a8c-accb-46d1aec48af7.png",
          "destination": "/assets/avatar/template/5.png"
        },
        {
          "source": "/assets/14083320-71d0-5e47-b99d-ed85fc1faaa5/51dcc359-da69-5d13-815c-c4485606baa6.png",
          "destination": "/assets/brand/aegis_logo.png"
        },
        {
          "source": "/assets/77decc11-b221-5f56-9ad2-5c56b9d73ea9/f7e7a8f5-676d-501d-86c1-7945c619279b.png",
          "destination": "/assets/content/imgbysyntiah.png"
        },
        {
          "source": "/assets/77decc11-b221-5f56-9ad2-5c56b9d73ea9/6c425bdd-c305-55bd-bfdc-fddeae0d789f.jpg",
          "destination": "/assets/content/preview_poster.jpg"
        },
        {
          "source": "/assets/77decc11-b221-5f56-9ad2-5c56b9d73ea9/8ecd14a7-8c73-5803-b3b3-890fd292a3ce.png",
          "destination": "/assets/content/reward.bg.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_getstated/cb6c1cb2-7a88-5f77-b0cf-d152e632fa63.png",
          "destination": "/assets/docs/_getstated/step3.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_getstated/984d2c8d-4634-5dcf-a780-bb2e547def11.png",
          "destination": "/assets/docs/_getstated/step4.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_getstated/cef47398-7f10-53c9-b0b9-e1c4255ec0e4.png",
          "destination": "/assets/docs/_getstated/step5.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_getstated/fa62df3b-26e0-5527-8ff8-c173981db266.png",
          "destination": "/assets/docs/_getstated/step6-apikeylogin.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_getstated/1d879577-6f5c-5bbf-9b72-050aa5100f4d.png",
          "destination": "/assets/docs/_getstated/stepone.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_getstated/510360b9-7896-50d2-b333-edfd4f43e268.png",
          "destination": "/assets/docs/_getstated/steptwo.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/blacklistingakey/af8af8dd-3345-5245-9c2b-19860ca493ab.png",
          "destination": "/assets/docs/_usermanual/blacklistingakey/1.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/blacklistingakey/85b78d0f-e320-5d43-ac2e-3c2171a2b1cd.png",
          "destination": "/assets/docs/_usermanual/blacklistingakey/2.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/blacklistingakey/6e0fe97f-6de8-5275-9a7b-1976dbce7247.png",
          "destination": "/assets/docs/_usermanual/blacklistingakey/3.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/blacklistingakey/f532ecc3-68ca-59f3-b7ce-06a2785291d5.png",
          "destination": "/assets/docs/_usermanual/blacklistingakey/4.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/importusers/b0cf15fd-588a-538e-bd2c-3fe8eae74c58.png",
          "destination": "/assets/docs/_usermanual/importusers/1.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/importusers/93e99a48-394a-5b8a-8d39-4add757148bb.png",
          "destination": "/assets/docs/_usermanual/importusers/2.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/importusers/7d29bc5e-073e-5822-aff6-2034845c19d8.png",
          "destination": "/assets/docs/_usermanual/importusers/3.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/importusers/d2083b60-8677-571f-8605-5c080accb5c3.png",
          "destination": "/assets/docs/_usermanual/importusers/4.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/scriptnproject/192adca0-cd04-5eec-b22e-0d5f5848f0a6.png",
          "destination": "/assets/docs/_usermanual/scriptnproject/1.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/scriptnproject/2f74f84e-4e73-573a-9016-ec236ed389cf.png",
          "destination": "/assets/docs/_usermanual/scriptnproject/2.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/scriptnproject/e9d88ca1-cee2-5320-8609-1de7c79b0205.png",
          "destination": "/assets/docs/_usermanual/scriptnproject/3.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/scriptnproject/05e5d023-cba1-5945-8072-4a978120c6e4.png",
          "destination": "/assets/docs/_usermanual/scriptnproject/4.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/scriptnproject/4d75890d-edbf-5e9a-be6c-47075fa00ed7.png",
          "destination": "/assets/docs/_usermanual/scriptnproject/5.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/scriptnproject/44df0fa8-4921-5b94-b87f-8f505768aa53.png",
          "destination": "/assets/docs/_usermanual/scriptnproject/6.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/scriptnproject/dc1cf930-f17f-53d8-b4bb-a2038a048da3.png",
          "destination": "/assets/docs/_usermanual/scriptnproject/7.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/sessions/hb/19fe9970-9b72-5ec3-9fb6-145dac89c819.png",
          "destination": "/assets/docs/_usermanual/sessions/hb/1.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/sessions/hb/02a68533-e2c6-5059-9d00-a0201c2f7965.png",
          "destination": "/assets/docs/_usermanual/sessions/hb/2.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/sessions/hb/698d235d-e41e-5f21-b011-4be3d2fad795.png",
          "destination": "/assets/docs/_usermanual/sessions/hb/3.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/sessions/hb/2a9e5431-754f-521b-882c-5a29be1f5f1f.png",
          "destination": "/assets/docs/_usermanual/sessions/hb/4.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/sessions/hb/fe24df7e-b481-5cf6-97eb-444241d546d5.png",
          "destination": "/assets/docs/_usermanual/sessions/hb/5.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/setupbot/c173b3bc-d925-5a86-9349-13ba0634dcbc.png",
          "destination": "/assets/docs/_usermanual/setupbot/1.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/setupbot/b5980a37-86cf-56bb-8a1c-40af4594fa13.png",
          "destination": "/assets/docs/_usermanual/setupbot/2.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/setupbot/bf2e10b6-fd90-5e1d-9d58-a3d35320ee42.png",
          "destination": "/assets/docs/_usermanual/setupbot/3.5.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/setupbot/1eedc9ea-631b-57c9-aea6-b0e771f31f13.png",
          "destination": "/assets/docs/_usermanual/setupbot/3.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/setupbot/db2c0f21-57c0-569a-828f-baa065cd1ee7.png",
          "destination": "/assets/docs/_usermanual/setupbot/4.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/setupbot/89214cad-f089-5dbb-9a47-024df226efc2.png",
          "destination": "/assets/docs/_usermanual/setupbot/5.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/whitelisting/fromdashboardfr/93a4aaed-a4a2-5020-93af-50faf096db6f.png",
          "destination": "/assets/docs/_usermanual/whitelisting/fromdashboardfr/1.png"
        },
        {
          "source": "/assets/e1300c6b-aadc-5ac3-abf7-cf99b448b84d/_usermanual/whitelisting/fromdashboardfr/f53cb8c0-2359-56d4-99e4-74505c39e8a8.png",
          "destination": "/assets/docs/_usermanual/whitelisting/fromdashboardfr/2.png"
        },
        {
          "source": "/assets/03c172ba-847d-55f2-bab6-89a1ac10fbf2/c6a49bff-1446-591e-99f7-ce20fe3cd9b3.png",
          "destination": "/assets/jokes/abatukan.png"
        },
        {
          "source": "/assets/1f328100-af31-5e3f-9238-365c6d3569b1/44522216-2849-5e77-9359-b4d798f80380.webp",
          "destination": "/assets/maps/bg.webp"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/executors/9fb0f7b7-c92e-557c-a331-9ee6ca08a747.png",
          "destination": "/assets/marketing/executors/codex.png"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/executors/d0b399ae-6e49-5143-9b07-4c8b08178f54.png",
          "destination": "/assets/marketing/executors/delta.png"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/executors/75d59a01-4770-584c-8f86-1cdf41f2ac22.png",
          "destination": "/assets/marketing/executors/potassium.png"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/executors/7e4e7ceb-82dd-545d-b414-f36814e6447b.svg",
          "destination": "/assets/marketing/executors/volt_icon.svg"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/executors/be34efba-dee4-5e6f-809c-48063c013293.png",
          "destination": "/assets/marketing/executors/wave.png"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/flags/9c5671ab-5abe-5ad4-9082-96befd5bd158.svg",
          "destination": "/assets/marketing/flags/br.svg"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/flags/e0df015b-e09b-5361-97d4-6652847861b9.svg",
          "destination": "/assets/marketing/flags/id.svg"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/flags/94f391ff-b29f-53b5-883f-fd9f0d1d17b7.svg",
          "destination": "/assets/marketing/flags/kr.svg"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/flags/59d04ba6-6ad7-56af-af5c-f7d5d7dd5e4f.svg",
          "destination": "/assets/marketing/flags/sg.svg"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/flags/0f1ad4b3-3b61-58d0-9804-53fe4443fb8d.svg",
          "destination": "/assets/marketing/flags/us.svg"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/games/5e539460-00ee-58b4-a48c-e64b6edb5ff8.png",
          "destination": "/assets/marketing/games/bloxfruits.png"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/games/99fd84ce-d7c9-5c0d-8679-d28e153871fa.png",
          "destination": "/assets/marketing/games/cdid.png"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/games/2a1acaae-38f9-5f4f-a1ac-f1f38b53c0d8.png",
          "destination": "/assets/marketing/games/dds.png"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/games/98ee3063-24fa-5983-9c5e-8f316fea9349.png",
          "destination": "/assets/marketing/games/fishit.png"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/games/5dab16c8-d0b4-5f6a-b6ca-819ecbe6b0b2.png",
          "destination": "/assets/marketing/games/growagarden.png"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/games/4f61fd40-d69c-5353-a49c-536e661745b6.png",
          "destination": "/assets/marketing/games/sailorpiece.png"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/pfp/f8021632-3247-5b7d-a88a-b532de295e25.jpeg",
          "destination": "/assets/marketing/pfp/1.example.jpeg"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/pfp/1adb5d37-a22d-54ef-b101-60e237a284e3.jpeg",
          "destination": "/assets/marketing/pfp/2.example.jpeg"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/pfp/8fad3130-4e6e-597f-ab68-5612b92d3b34.jpeg",
          "destination": "/assets/marketing/pfp/3.example.jpeg"
        },
        {
          "source": "/assets/8c31b607-9bf6-5fce-8ad2-3d6bd783febf/pfp/349609d3-aa5e-53c9-a0fe-6c5dc4b6ce1b.jpg",
          "destination": "/assets/marketing/pfp/4.example.jpg"
        },
        {
          "source": "/assets/3f1af99f-679f-551f-af7d-70eb983a561f/9aca77c8-424b-5bff-850b-a64bed4b433c.png",
          "destination": "/assets/plan/max.png"
        },
        {
          "source": "/assets/3f1af99f-679f-551f-af7d-70eb983a561f/2231b44d-a5d5-5243-88d3-d529feba08b1.png",
          "destination": "/assets/plan/pro.png"
        },
        {
          "source": "/assets/3f1af99f-679f-551f-af7d-70eb983a561f/c46d53e7-acca-58cb-8f43-19d0ab82f8f9.png",
          "destination": "/assets/plan/proplus.png"
        },
        {
          "source": "/assets/3f1af99f-679f-551f-af7d-70eb983a561f/a0d95086-1d75-5537-bdda-1e021d5133d5.png",
          "destination": "/assets/plan/starter.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/212c4eed-ee0d-548b-b9d0-3b8aad2f6f57.png",
          "destination": "/assets/rewards/asiangothic.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/d3dfc4e7-54aa-5152-94d9-218908b51faa.png",
          "destination": "/assets/rewards/bstshrt.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/a86b42d9-ad43-5900-a846-d636bc3b0e2b.png",
          "destination": "/assets/rewards/cutyio.reward.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/7758ae8b-4841-5f11-b8b6-d64f451767b8.png",
          "destination": "/assets/rewards/dashboard-preview.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/5e60e19d-c03c-584f-a67f-7ecb1ed6c59f.png",
          "destination": "/assets/rewards/kicianet.reward.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/landing/966c82b7-0a79-52fd-86e6-806dcf9320e4.png",
          "destination": "/assets/rewards/landing/1.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/landing/455b670a-58bf-5db7-8aef-95f16361d722.png",
          "destination": "/assets/rewards/landing/123.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/landing/f9604cc3-24e0-531f-8747-b28b4fba68f2.png",
          "destination": "/assets/rewards/landing/2.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/landing/beaeb3ea-1e61-59cf-99c9-db2344b87fdd.png",
          "destination": "/assets/rewards/landing/3.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/landing/dacddd70-d0a7-54ef-8907-61cd12296bf5.png",
          "destination": "/assets/rewards/landing/4.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/landing/dff48173-68ed-5229-8edc-eb06e032d35a.png",
          "destination": "/assets/rewards/landing/phone.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/landing/2d9c240d-295d-5772-8b55-66e5d2a71b0f.png",
          "destination": "/assets/rewards/landing/preview1.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/landing/9f9db880-6053-571d-915c-256a246d0868.png",
          "destination": "/assets/rewards/landing/resultkick.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/landing/593dd5ba-7212-50a0-98b6-f172a5013df8.png",
          "destination": "/assets/rewards/landing/section3.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/landing/341ddf27-601d-55bf-9668-535619fbe3b9.png",
          "destination": "/assets/rewards/landing/th.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/landing/a6e94889-43d4-5018-af33-47e4db079fa1.png",
          "destination": "/assets/rewards/landing/verifikasiberhasil.ass.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/landing/04a7989b-90de-5638-803e-a1c28f66ac32.svg",
          "destination": "/assets/rewards/landing/wowtiah.svg"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/28f07c7d-f375-51da-bb73-4fc79972f852.png",
          "destination": "/assets/rewards/linkvertise.reward.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/f60c28a3-170a-5d73-ba5a-9e1f1b0ba6cf.png",
          "destination": "/assets/rewards/lockr.reward.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/b7097a61-10a7-5e7d-aa92-5ecbbe6f47e1.png",
          "destination": "/assets/rewards/lootlabs.reward.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/63ba4dab-bac7-54ce-9c71-932b805fd0e8.png",
          "destination": "/assets/rewards/rinkupro.reward.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/cc9b844a-d3b6-5d12-af53-80b89764f5ae.png",
          "destination": "/assets/rewards/shortjambo.reward.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/6ed42b43-c4c4-5fac-826e-46d14c53e6df.png",
          "destination": "/assets/rewards/shrinkearn.reward.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/3ee3ba98-3eb4-5a18-846d-5dea2a8c629d.png",
          "destination": "/assets/rewards/shrtfly.reward.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/3cecf8e1-d6a0-5ac6-82de-5bfc449413cb.png",
          "destination": "/assets/rewards/test1.png"
        },
        {
          "source": "/assets/563b6bec-ebd4-5f00-86b2-52379cbe2000/c0d81986-9ba2-514c-b30a-410b8d11f88d.png",
          "destination": "/assets/rewards/workink.reward.png"
        },
        {
          "source": "/assets/d0dcb5fd-38c3-515e-a089-13fd809c7134/fonts/c282b502-4546-50fc-b396-d7618120541c.woff2",
          "destination": "/assets/styles/fonts/goth-Bold.woff2"
        },
        {
          "source": "/assets/d0dcb5fd-38c3-515e-a089-13fd809c7134/fonts/75c59382-9668-52e7-af7b-528a9d2eed36.woff2",
          "destination": "/assets/styles/fonts/goth-BoldItalic.woff2"
        },
        {
          "source": "/assets/d0dcb5fd-38c3-515e-a089-13fd809c7134/fonts/b804105f-1511-5cc2-83d6-4aa08adc9249.woff2",
          "destination": "/assets/styles/fonts/goth-Italic.woff2"
        },
        {
          "source": "/assets/d0dcb5fd-38c3-515e-a089-13fd809c7134/fonts/0e7d672b-b4df-5f4b-9260-c8db3bea289c.woff2",
          "destination": "/assets/styles/fonts/goth.woff2"
        },
        {
          "source": "/assets/b477a90b-7c69-527d-acda-d117ed01e09c/a41c85c1-425f-5977-967e-1c6210a13435.png",
          "destination": "/assets/synccodeuploadedcontent/comingsoonby7yuw.png"
        },
        {
          "source": "/assets/b477a90b-7c69-527d-acda-d117ed01e09c/b744d230-b9ec-5085-81bb-c258677d4a6d.png",
          "destination": "/assets/synccodeuploadedcontent/imgb.png"
        }
      ],
      "afterFiles": [],
      "fallback": []
    }
  },
  "appDir": "/Users/hillaryabigail/Downloads/lua-aegis-stack/lua-aegis",
  "relativeAppDir": "",
  "files": [
    ".next-prodtest/package.json",
    ".next-prodtest/routes-manifest.json",
    ".next-prodtest/server/pages-manifest.json",
    ".next-prodtest/build-manifest.json",
    ".next-prodtest/prerender-manifest.json",
    ".next-prodtest/server/functions-config-manifest.json",
    ".next-prodtest/server/middleware-manifest.json",
    ".next-prodtest/server/middleware-build-manifest.js",
    ".next-prodtest/server/app-paths-manifest.json",
    ".next-prodtest/app-path-routes-manifest.json",
    ".next-prodtest/server/server-reference-manifest.js",
    ".next-prodtest/server/server-reference-manifest.json",
    ".next-prodtest/server/prefetch-hints.json",
    ".next-prodtest/BUILD_ID",
    ".next-prodtest/server/next-font-manifest.js",
    ".next-prodtest/server/next-font-manifest.json",
    ".next-prodtest/required-server-files.json",
    ".next-prodtest/server/instrumentation.js"
  ],
  "ignore": []
}