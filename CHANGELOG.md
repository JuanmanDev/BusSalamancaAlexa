## [1.15.1](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.15.0...v1.15.1) (2026-12-31)


### Bug Fixes

* **skill:** log why Alexa refused an answer, and send it none back ([0ca9d90](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/0ca9d90e0df25a9a39be73ef41a2d55f66e6d904))

# [1.15.0](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.14.0...v1.15.0) (2026-12-31)


### Bug Fixes

* **web:** stop drawing buses the feed has forgotten ([264c5d7](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/264c5d7f5985c05cab623a751390296541bb4f4f))


### Features

* **web:** estimated buses in their own colour, also in the list of each line ([6a3750f](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/6a3750f94d76ead74cac2ee82c5da0a6b90f4195))

# [1.14.0](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.13.0...v1.14.0) (2026-12-30)


### Bug Fixes

* **web:** do not list a bus as arriving where its trip has ended ([a059445](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/a0594457cf2c77d3cae92e0d45197420a1d7b1b6))


### Features

* **web:** a page on how to connect an AI assistant ([116f506](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/116f5068b933890c3cb9455c2af1e2b30f05634b))
* **web:** a page with the buses of each line, and the ones coming to a stop ([4d03b59](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/4d03b5920a44f570319942e1b4a9545a25a89973))
* **web:** place buses by the time their line takes between stops ([1f4bb6c](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/1f4bb6c525aa3851e7cf78a6e3f072d75b097cf4))

# [1.13.0](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.12.0...v1.13.0) (2026-12-29)


### Bug Fixes

* **web:** keep estimates precise when a bus waits at the end of the line ([31644f8](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/31644f83f1ad42ed301b894e3846eac0727da0e4))


### Features

* **web:** keep everything read from the feed, compressed, for good ([d011021](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/d011021c0432dbca3a74e6ad78005356fbaf5b10))
* **web:** say now and then that bus positions come late ([1e381d1](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/1e381d1e86e62d5c9bb1e6f27d8c244dba698d59))

# [1.12.0](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.11.0...v1.12.0) (2026-12-28)


### Features

* privacy policy and terms of use on their own pages ([0b2fca2](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/0b2fca24988e675f05ac4e7f2028f91e7d7ba974))
* **skill:** show the time with seconds on the Echo Show screens ([1cb434d](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/1cb434db5fea1950438d1aa1e32a96b31a667b9d))
* **web:** place buses by the time to their stops when their position fails ([d92f028](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/d92f02865f51cfd3ac698517c5f5bdbb4c63e5b5))

# [1.11.0](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.10.0...v1.11.0) (2026-12-24)


### Bug Fixes

* **web:** show a plain map in browsers without WebGL ([445873a](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/445873a63310ef16729d0056c1f1585a8f7cfe4f))


### Features

* **web:** draw the city's lines while the map loads ([3ed3a4e](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/3ed3a4e283e2b1a057b3c533b193519db9ee4f57))

# [1.10.0](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.9.3...v1.10.0) (2026-12-23)


### Bug Fixes

* **web:** send clicks and views to Umami ([7003b2d](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/7003b2dec9d6c168158cfa0e46d55c36d6640861))


### Features

* **skill:** short answers, a choice of lines and whether the bus is near ([16f0e23](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/16f0e2358d69b220dd7281c6ddec4dcc16c89d8e))
* **web:** choose the map style ([35ab1b9](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/35ab1b9bd8e1f43caf1880a4282c7acab0f81127))
* **web:** draw each line along the streets a bus can use ([5f74367](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/5f743679d21f0f7eed322ade77533e1b3c670d6f))
* **web:** find pages and closed streets in the search ([c4ae527](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/c4ae52790ff0790a18a408a4a63e3f28a0b7e1c8))
* **web:** follow a bus smoothly, filter the map and re-centre it ([8dbaa76](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/8dbaa76c56e9b4b1914bdc9d007ea00b066b17c3))
* **web:** list every line that serves each ride in the planner ([4614c6a](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/4614c6af7bc568210e5e138b2c147bcfbf026b29))
* **web:** new home, compact lists and transitions between pages ([1c86277](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/1c86277f26f6d1a9c97fef327982770b2576b81c))
* **web:** offer the app's functions to browser agents (WebMCP) ([eb3a26c](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/eb3a26c08dc9d024ca3aad1968b63d0004d8c423))
* **web:** see where the bus you are waiting for is ([70dee0d](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/70dee0da9dc71ec67adbd1d5fef493e559c8f2d2))
* **web:** share pictures, page titles, real 404s and compressed answers ([72aba7d](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/72aba7ddd8a748ca4e5d9976ceb127f4717e0e86))
* **web:** show roadworks and closed streets ([31a1cf5](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/31a1cf5b4c74ab4b459da0cf8fdcd9e29ee4331a))
* **web:** tell how far away every bus is ([7a05a4d](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/7a05a4dfd5382c05d9127f95c1ba0abff5d4618a))
* **widget:** redesign with a map, line colours and a button to the skill ([9753f74](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/9753f74988eed80060d331bf695a0513aeb76689))

## [1.9.3](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.9.2...v1.9.3) (2026-12-22)


### Bug Fixes

* **widget:** do not highlight an unconfirmed bus as about to arrive ([a4355ce](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/a4355ce2f95ea3f65b0c328f51b354b3918d64b0))

## [1.9.2](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.9.1...v1.9.2) (2026-12-22)


### Bug Fixes

* **skill:** declare the address permission by its manifest name ([ac924a1](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/ac924a1c0b8d0230c9534741b276255533ae190f))

## [1.9.1](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.9.0...v1.9.1) (2026-12-22)


### Bug Fixes

* **web:** name every end when a line has trips that stop short ([aa94443](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/aa94443b66af58ca44129945ca1774c1b34dcb66))

# [1.9.0](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.8.1...v1.9.0) (2026-12-22)


### Features

* approximate street search, readable stop names, arrival clock and touch on Echo Show ([e8b1e26](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/e8b1e266b6783c090635164c3968e3cf3b107442))
* save "this stop", ask about one line, more phrases and five more languages ([c537257](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/c537257b204f34856e4149892e94e8711d9eaa9b))
* warn about ghost buses and estimate their arrival from position and timetable ([d065497](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/d06549745ba9f72fb90ad4c161d293be49c34d31))

## [1.8.1](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.8.0...v1.8.1) (2026-12-21)


### Bug Fixes

* **deps:** parse SIRI XML with the maintained @xmldom/xmldom ([75e19a5](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/75e19a5bfcd746177c4380e9d843c8ac202369c9))

# [1.8.0](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.7.1...v1.8.0) (2026-12-21)


### Bug Fixes

* **alexa:** log the request type when a call is rejected ([496f21e](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/496f21e98d4dd53c6d74a4208d6da2b2a064ca4a))
* **web:** frame the map for the window it is shrinking into ([087dbfc](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/087dbfcee7b28e8f7e72bf247a6e7bc954ac7445))
* **web:** share one call to Salamanca de Transportes, and pause when it refuses ([8710716](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/871071623209fa2970d0c39dd316ee347c68e5de))


### Features

* **alexa:** show a live map on the Echo Show, and nearby stops from the device address ([be8c00f](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/be8c00fbc7ee1b5d45a90031556180d1e429e648))
* **web:** deliver arrival alerts from a service worker ([cda59d3](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/cda59d3c19b81a105cd017f2769ba53da0d0ad15))
* **web:** explain how an arrival time is calculated ([6bfec84](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/6bfec84a19fa8fbe5cc860dc206c66fd8d29fbe5))
* **web:** fill an empty destination from the line catalogue ([ed940b4](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/ed940b4073a7c04e9900ee9ab29bec37f03cb4c3))
* **web:** show today's street closures on the line, with the stops they touch ([e4d45dd](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/e4d45dd4da7fe943da7820deb7e108572410f751))

## [1.7.1](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.7.0...v1.7.1) (2026-12-20)


### Bug Fixes

* **alexa:** offer Gran Vía, a street that has stops ([03b2e74](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/03b2e74f34844cea6f7cf2e7473d3ca8e561c179))

# [1.7.0](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.6.0...v1.7.0) (2026-12-20)


### Features

* **alexa:** say favourite and nearby stops, and find a stop by street ([d656ba6](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/d656ba6f7f6920a5f4b3e4d4435aec49801c524c))

# [1.6.0](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.5.1...v1.6.0) (2026-12-19)


### Bug Fixes

* **web:** frame the map from the page's window, stops always above buses ([e4ad9c5](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/e4ad9c54d1194d770069356675de226c3bcfdf2d))
* **web:** keep oxc's tsconfig lookup for .vue files inside web/ ([2bdbd5e](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/2bdbd5e7e5099be06ec9ad367ce39f2ed313ee61))
* **web:** service worker caching that never ran, bell that lost its bus ([16ac80a](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/16ac80aa8bea51c2b7d8ba2cfa9e8a4c00d7a027))


### Features

* **alexa:** one arrival for voice, skill and MCP; harden what Alexa+ gets wrong ([c9f8c84](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/c9f8c84756ac4f66b6cf26f7bb81a35b71087ab2))
* **web:** home answers "when is my bus" at a glance ([f2d2f43](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/f2d2f4391538b1ec12abf3574455008d75bb935e))
* **web:** learn SIRI's arrival error and say how sure an arrival is ([c57c084](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/c57c084c6f6dbe1b24b24ba3c1da1ce7d7dfa0f1))
* **web:** never show old arrivals or bus positions as live ([732dcce](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/732dcce7e7d665fc9650b5276a95caa54858d60a))


### Performance Improvements

* **web:** one live map everywhere, off the critical path ([491f2e9](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/491f2e9d3c9151b2cfc5ae777110782feaca9e26))

## [1.5.1](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.5.0...v1.5.1) (2026-12-18)


### Bug Fixes

* **alexa:** accept the larger requests Alexa+ sends ([81cab7b](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/81cab7b2c122afd222eb121d775db64d32011464))

# [1.5.0](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.4.0...v1.5.0) (2026-10-28)


### Features

* **catalogues:** use JSON API fallback for arrivals, stops and route geometry ([2074919](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/207491945bb3a642d00a3829d855a4869e3b545b))
* **transportes:** add client for Salamanca de Transportes JSON API ([62f6880](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/62f6880543cd3b7c4237c9f25a265828afd4aac8))


### Performance Improvements

* **reference:** serve cached catalogue immediately and refresh in background ([a412067](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/a41206759aeafc0cb77f6b5283e767c79b514081))

# [1.4.0](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.3.0...v1.4.0) (2026-09-06)


### Features

* say when the bus service cannot be reached, instead of "no buses" ([b9d67a7](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/b9d67a741638fa0b1101c228abf96b002d00a4a0))

# [1.3.0](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.2.1...v1.3.0) (2026-09-06)


### Features

* **seo:** breadcrumbs, a truthful lastmod, and a sitemap that is not frozen ([85cb16e](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/85cb16e25deab0a49616a63596b5f262559bd931))

## [1.2.1](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.2.0...v1.2.1) (2026-09-05)


### Bug Fixes

* **web:** stop an empty SIRI catalogue from blanking the site and the sitemap ([50fd83c](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/50fd83c90fcd1b679e5d3e9ba2136ac7973750b8))

# [1.2.0](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.1.2...v1.2.0) (2026-09-03)


### Features

* **mcp:** expose the bus data over the Model Context Protocol ([bfb6fba](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/bfb6fbad54660de1f470c27775156423e4e184d0))

## [1.1.2](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.1.1...v1.1.2) (2026-09-03)


### Performance Improvements

* **widget:** share one SIRI call per stop with the website ([b74d93a](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/b74d93a3216c3ef5760cdabe1fb6c8fa3e71490a))

## [1.1.1](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.1.0...v1.1.1) (2026-09-03)


### Bug Fixes

* **widget:** declare the widget package on the PackageManager interface ([1f33e41](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/1f33e41b017115fbb5cf541dd09a15e4713ca675))

# [1.1.0](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.0.1...v1.1.0) (2026-09-03)


### Features

* **widget:** Echo Show widget showing the saved stop, refreshed every 30s ([233a581](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/233a5815cc1d40ed77e8bd37814d96ec474fde3c))

## [1.0.1](https://github.com/JuanmanDev/BusSalamancaAlexa/compare/v1.0.0...v1.0.1) (2026-09-02)


### Bug Fixes

* **alexa:** make the skill package pass Amazon's validation ([e34cd54](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/e34cd544deb04fbb70a6c578ac5d36210d790e15))

# 1.0.0 (2026-09-02)


### Bug Fixes

* added dynamosdb name based on environment ([3b8a064](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/3b8a0640cd7783ab127a257388061831e14e0a21))
* almost everything works fine :D ([848cd9b](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/848cd9b5a8f9d99b4598c301540f5e5e9fcfd7d9))
* animation missing ([a208b0c](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/a208b0cef9a866718f53b46f9c54181fbb54fb40))
* back button on settings page ([4284348](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/428434896b4eefdf2c53bf87c9d77dd1f58b0599))
* better hint ([57855e0](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/57855e0c18ff35af52d64c64d5b3f9484b9898af))
* card template ([eddbac8](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/eddbac826a357d732095363ae1524d82ce4f174a))
* change theme selector ([b28c56c](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/b28c56c8e795f346521b24f1b3c2349d1679220f))
* click on vehicle ([c57d790](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/c57d7908747e6b447ebb72ab7d9e6a99be4c5819))
* create docker on github actions ([2f60cc7](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/2f60cc7801b58bc9cbc473391775c83e7d8c016d))
* differente message on empty response ([127a498](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/127a49868b2e6c71f2374964be013db3ae46590d))
* double padding right on map ([0dff568](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/0dff568d43b615dd17a97191b208b8ea830bd58d))
* padding on icon on mobile ([3f7a5b0](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/3f7a5b05ec73b83f34ff9834a169096d923c0c88))
* seems to be fixed the animation and padding problems on map ([8df48d7](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/8df48d7a6dceac71d7ab9cfe037e4323e0414473))
* select on mapa con route ([c012ed6](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/c012ed6c7e752426049754948e5c734cc413e10c))
* title text ([0a7427b](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/0a7427bb0b971061d98406d91ac576ec9db78a89))
* updated package.json when relase ([db06d4b](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/db06d4bc06dbc9ef87e479075fdd0dab1a1df95a))
* xmldom install ([6b040ae](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/6b040ae55a0696b1841e3d8655ef04cfa4b7e282))


### Features

* Add bus stop detail page with real-time arrival display, state management, and bus-related types. ([4db7285](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/4db7285bc27dfb9db1f1bd06a63d3f2aaa3250e4))
* Add composables `useBusStops` and `useBusLines` for fetching bus stop and line data. ([7600c27](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/7600c2704b642c814c94843565a5139be8bc5757))
* Add settings and notifications pages, bus arrival notifications, and expand internationalization with new locales. ([867ea30](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/867ea30d11f515c285248185fc2eb7f777ab6c02))
* adde stops multicolor and better map interaciton ([81c6f97](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/81c6f973e850097e159ab7fbf3ef7f42300840f6))
* added card apl + refactors ([e1ead13](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/e1ead138572f45f910af76787817f66136969b4e))
* added card for CheckMyStopIntentHandler ([26330a5](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/26330a5e70a62ce0b223b1d3b87cb58c3788028c))
* added IS_DEV property ([bf131d1](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/bf131d1a0b9110a918ba93ba108e861e0d1f1f79))
* added multilangauge + basic fixes ([e16b1c5](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/e16b1c54d8fecbfa4c707dcb8294766cdb96fb8c))
* added tracking ([cbc8c67](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/cbc8c67f3db67c917e1f4fc9acb99b308a15d1d6))
* **alexa:** make the skill work on Alexa+ ([e33d487](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/e33d4879c606d79adf87072a714a390c893c038a))
* basic verison of enhanced mappreview with animations ([82b4d58](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/82b4d589883c18ed5fc425e48373add44bfcdafc))
* better hints ([e71de2f](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/e71de2f398f34061e15852cc8969cc6d2149d814))
* clena project ([980feeb](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/980feeb7939508e55d7d26cf7504251fce41a6e2))
* created lambda starting testing ([d166c3a](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/d166c3a39abb4a53686a095eb695aeb56674c1cf))
* desktop view split into right to the content ([a53a94b](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/a53a94bbce128c311afc611b13125e4dc930714f))
* el mamap muestra paradas y aubouses ([bab3cd7](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/bab3cd7b4c7f5f5efea851e9f68b0dc92d721bf1))
* good refactor and added card on most of the common situations ([6139ba5](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/6139ba53a7cbf917fb75116e10ef3743b28f8b63))
* help page + minor improvements ([81e6b90](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/81e6b9012f73bf6dcdd1106ecb15bc8b280bac65))
* huge performance imporvement ([89a7351](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/89a7351074424413e60c33c5fdd3a342f3e87afd))
* images + better texts ([820e9eb](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/820e9ebd7dd2d054074268e3c86b2a62c6287775))
* Implement bus arrivals display, global search, and route details page. ([8e75c0a](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/8e75c0ae93b039f2d27d92b893febe69c954111c))
* Implement bus line detail page with interactive map displaying real-time vehicles, stops, and routes. ([e98a9eb](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/e98a9eb5624114f5427808104cb4a88ecd8f76d6))
* Implement bus routing, including real-time vehicle display and path calculation. ([e2d3c88](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/e2d3c88f9da22bdfeca9f51de35f99c7e6b27455))
* Implement Bus Salamanca Alexa skill including bus data fetching, handlers, and deployment infrastructure. ([24f1ae1](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/24f1ae1efb18aa16a50b2976ad8544363994981a))
* Implement bus stop monitoring data fetching and processing, including XML parsing, time calculations, and API interaction. ([9fa9274](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/9fa92748c7b538ab8c08a31afbf49da948204444))
* Implement homepage with map, geolocation-based nearby stops, favorites, and recents. ([9adc1bc](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/9adc1bc4478909a2af2fec5345e08dc1dbd83b8b))
* Implement initial web application with bus line listings, map display, and routing capabilities. ([2076a2e](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/2076a2e9bf5c3a9c69e788f91bdbb0859a5c2a3e))
* Implement interactive map functionality for displaying bus stops, vehicles, and routes with dedicated state management and UI components. ([c28f5d6](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/c28f5d6c1ac8b55477a3418d843d6794008b6b9e))
* Implement SIRI service client for real-time information and add a local test script. ([36e95eb](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/36e95eb76ecd2b96db483dcd72addbb1fbbc3bc2))
* imporve backgroudn cards ([5a8ae91](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/5a8ae91878403e7883ca374fcb48e7cc9ce931ef))
* improve routes ([6d04acd](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/6d04acda57db2838331ec41a29f225f4d513f783))
* improved card text to be more than 2 lines ([0f946da](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/0f946da5ba55fbbaa9a7eaf3bb42d368ad4f91cb))
* improved help txt ([9d95f6b](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/9d95f6b58419c17cbbdb4160f67215b0a65b68d9))
* improved texts ([1017a34](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/1017a34e147b98738f8ed2e243c3d45e9b8c174e))
* imrpove mappreview aniamtions ([0055026](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/00550264b54509d62b533e405650f593670dfb1e))
* incrfeased timeoput to get data from servers ([9d1ac34](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/9d1ac34fdc10bb538e6810000b06e31e9992fbf9))
* initialize Nuxt.js web application with a settings page and PWA capabilities. ([978c4ae](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/978c4ae007df0f11cdabb3f772b21ad4ff7f4092))
* integrate positions REST API, translate map card, add ETAs ([0e085c6](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/0e085c6af124382742ad881c870c621d2673770f))
* osrm to path details + impremenvetn between route paage ([fce37cb](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/fce37cbd7337c5a5fa8dc6182b6c7f5c26e03f2e))
* scaffold Nuxt.js web application with PWA, real-time bus vehicle aggregation, and map-based line display. ([f8dad51](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/f8dad51566c2800c808590c29ee8a03e5d8ce8fc))
* start organizing repo ([3da2db2](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/3da2db2e39f400d327b731596b20a37b92fd8e83))
* start working on the get mroe detailed data ([069cfd4](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/069cfd4e25ffb177c54179632c3e74c3849aed79))
* this is working now ([3c06b63](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/3c06b63dafcb154b2f37c2f6cc277e2d417a9d48))
* trnaslate router placeholders ([20c138e](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/20c138e93ad916eabf5cc9de4742858ce9677f38))
* update README and package.json with detailed project information ([f1d8283](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/f1d8283bb7ffb6ce36d695526099955ccbf28311))
* update recomendation ([2d0f1a0](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/2d0f1a01038ab6e393f410f3ef1f1be48616f601))
* web almost perfect ([247fe44](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/247fe44bcdc5b2f76293e4b3714b5f7bd30742ec))
* web refactor storage and works better ([1ffe2aa](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/1ffe2aa69dcbabfebcbba9ff90b02013f34e61bb))
* web version 0.0.0 ([3e0e8d2](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/3e0e8d2783ba7decf8e70abfa58a8066e43b089d))
* **web:** SEO (sitemaps, hreflang, JSON-LD) and a support card ([420789f](https://github.com/JuanmanDev/BusSalamancaAlexa/commit/420789f958ba63129fefb79614d2570b0a3e8fcf))
