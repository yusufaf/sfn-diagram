# Changelog

## [1.11.0](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.10.1...github-action-sfn-diagram-v1.11.0) (2027-01-02)


### Features

* **lint:** warn about mistyped Retry and Catch fields ([#763](https://github.com/yusufaf/sfn-diagram/issues/763)) ([84d6fc5](https://github.com/yusufaf/sfn-diagram/commit/84d6fc5d52a0248e5f07124ba436dd996e41055e))


### Bug Fixes

* **diff:** keep removed states visible under hide-catch ([#761](https://github.com/yusufaf/sfn-diagram/issues/761)) ([553ff78](https://github.com/yusufaf/sfn-diagram/commit/553ff78c5cda8b71dd91965089cc13fba72fab4f))
* **execution:** count an aborted Retry attempt in a state's attempts ([#760](https://github.com/yusufaf/sfn-diagram/issues/760)) ([e08cf5b](https://github.com/yusufaf/sfn-diagram/commit/e08cf5b4f7675571ea3e931291f99085733c9ae9))
* **graph:** reserve container markers before assigning ids ([#762](https://github.com/yusufaf/sfn-diagram/issues/762)) ([a869741](https://github.com/yusufaf/sfn-diagram/commit/a8697412bf14597be3c9112200a512027daf2ae6))

## [1.10.1](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.10.0...github-action-sfn-diagram-v1.10.1) (2026-12-13)


### Bug Fixes

* move the docs site to sfn-diagram.dev ([#737](https://github.com/yusufaf/sfn-diagram/issues/737)) ([c4ec8a4](https://github.com/yusufaf/sfn-diagram/commit/c4ec8a4435a37aad3b65709fe6ff092df165caa1))

## [1.10.0](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.9.3...github-action-sfn-diagram-v1.10.0) (2026-12-05)


### Features

* **action:** read .asl.yaml and .asl.yml files by default ([#721](https://github.com/yusufaf/sfn-diagram/issues/721)) ([625b20f](https://github.com/yusufaf/sfn-diagram/commit/625b20f652f2e84202e8074cbd0ac7cd92016741))
* **ci:** read .asl.yaml and .asl.yml files in comment gitlab ([#720](https://github.com/yusufaf/sfn-diagram/issues/720)) ([a51817b](https://github.com/yusufaf/sfn-diagram/commit/a51817bbe1a34d587e1976e3f2b94d49ad41b4b4))


### Bug Fixes

* **action:** report renamed ASL files in the PR comment ([#725](https://github.com/yusufaf/sfn-diagram/issues/725)) ([b83c68c](https://github.com/yusufaf/sfn-diagram/commit/b83c68cf350ca79e88f18ed9c06c88cc333d063d))
* **ci:** report renamed ASL files in comment gitlab ([#724](https://github.com/yusufaf/sfn-diagram/issues/724)) ([94c53be](https://github.com/yusufaf/sfn-diagram/commit/94c53be7316b213427cff8ddce4e17688df8fac4))
* quote bare substitution placeholders in linear time ([#726](https://github.com/yusufaf/sfn-diagram/issues/726)) ([8352af8](https://github.com/yusufaf/sfn-diagram/commit/8352af8e64fddef28d85f8b0ac94fe8ad68b5653))
* read ASL files with unquoted ${...} substitution placeholders ([#723](https://github.com/yusufaf/sfn-diagram/issues/723)) ([a2bab32](https://github.com/yusufaf/sfn-diagram/commit/a2bab32f0f890aadbd26eba4a07204ede22ac4b8))

## [1.9.3](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.9.2...github-action-sfn-diagram-v1.9.3) (2026-11-21)


### Bug Fixes

* **action:** ship llhttp's licence notice with the action bundle ([#663](https://github.com/yusufaf/sfn-diagram/issues/663)) ([56544c7](https://github.com/yusufaf/sfn-diagram/commit/56544c7bedfe5c133c61bca5d19a7838f02847cc))

## [1.9.2](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.9.1...github-action-sfn-diagram-v1.9.2) (2026-11-15)


### Bug Fixes

* **action:** ship third-party licence notices with the action bundle ([#656](https://github.com/yusufaf/sfn-diagram/issues/656)) ([a47499a](https://github.com/yusufaf/sfn-diagram/commit/a47499aa3d8e5dae6fbd12a6ec92d9b1b994ef27))


### Performance Improvements

* **svg:** draw edge paths without d3-shape ([#621](https://github.com/yusufaf/sfn-diagram/issues/621)) ([922d1af](https://github.com/yusufaf/sfn-diagram/commit/922d1afeabe470f717a2cfad2dda8c5e4300560b))

## [1.9.1](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.9.0...github-action-sfn-diagram-v1.9.1) (2026-11-14)


### Bug Fixes

* **deps:** update dependency minimatch to v11 [security] ([#633](https://github.com/yusufaf/sfn-diagram/issues/633)) ([3815766](https://github.com/yusufaf/sfn-diagram/commit/381576647a6a5fb2a517dcfed41a2890fa57a73b))

## [1.9.0](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.8.0...github-action-sfn-diagram-v1.9.0) (2026-11-09)


### ⚠ BREAKING CHANGES

* **html:** import generateHtml, generateHtmlAsync, generateViewerUpdate and the execution-HTML wrappers from sfn-diagram/html. generateDiagram, generateFromAwsResponse and SfnDiagramGenerator.generate throw for format 'html'.
* **execution:** `ExecutionStateStatus` and `TimelineEntryStatus` gain `aborted`, and `ExecutionMetadataSummary` gains a required `aborted` list. A branch or iteration stopped by another's failure, and every state still open when an execution is stopped, now report `aborted` instead of `failed`. Add a case or a `default:` branch to exhaustive switches.
* **layout:** `LayoutCache` exposes only `clear()` and `stats()`; `get`, `set` and `keyFor` are gone, and an SVG, HTML or PNG render rejects a cache `createLayoutCache` did not make. `StateNode.type` is now `NodeType` and `GraphEdge.type` is required.
* `DiagramOptions.pngQuality` is removed, so `exportPng` and `PngExporter` no longer accept it; it never affected PNG output. Use `PngExportOptions.scale` to control PNG resolution.
* `DiagramOptions.width` and `height` are removed; they never affected output. Size the SVG with CSS (its `viewBox` scales freely), or use `PngExportOptions.scale` for PNG resolution.

### Features

* **execution:** distinguish an aborted state from a failed one ([#606](https://github.com/yusufaf/sfn-diagram/issues/606)) ([a5626f0](https://github.com/yusufaf/sfn-diagram/commit/a5626f0f9ccbdcf90af671a2fbc8d66ec7a23ffe))
* **html:** move the interactive viewer out of the root entry ([#619](https://github.com/yusufaf/sfn-diagram/issues/619)) ([af42f4c](https://github.com/yusufaf/sfn-diagram/commit/af42f4caefad24529571d9bea264cf10a381759e))


### Code Refactoring

* **layout:** narrow LayoutCache and define the layout engine contract ([#604](https://github.com/yusufaf/sfn-diagram/issues/604)) ([ee5a254](https://github.com/yusufaf/sfn-diagram/commit/ee5a254fb91c6006d97b732fc36c064e251bd689))
* remove the deprecated DiagramOptions.width and height ([#602](https://github.com/yusufaf/sfn-diagram/issues/602)) ([65ad4e1](https://github.com/yusufaf/sfn-diagram/commit/65ad4e1c26586fae14e1217bdb901b3fd4ac0d0a))
* remove the no-op DiagramOptions.pngQuality ([#603](https://github.com/yusufaf/sfn-diagram/issues/603)) ([c141123](https://github.com/yusufaf/sfn-diagram/commit/c141123097f071ba861558f36a42cfac67abd372))

## [1.8.0](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.7.1...github-action-sfn-diagram-v1.8.0) (2026-10-31)


### Features

* **mermaid:** honour diagram options in diff and execution output ([#563](https://github.com/yusufaf/sfn-diagram/issues/563)) ([27ad93d](https://github.com/yusufaf/sfn-diagram/commit/27ad93d965605b60b5ea5511798039e7d4828d28))
* **svg:** add an idPrefix option for marker ids ([#565](https://github.com/yusufaf/sfn-diagram/issues/565)) ([6d4c6b7](https://github.com/yusufaf/sfn-diagram/commit/6d4c6b72ef80a2f87eeb87816a32b03388cd15e3))

## [1.7.1](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.7.0...github-action-sfn-diagram-v1.7.1) (2026-10-25)


### Bug Fixes

* **action:** diff a renamed ASL file against its old path ([#521](https://github.com/yusufaf/sfn-diagram/issues/521)) ([f80fc5a](https://github.com/yusufaf/sfn-diagram/commit/f80fc5acf05b9679d7fb50e2cc359e2e508b4148))
* find the start state by its node id, not the StartAt name ([#515](https://github.com/yusufaf/sfn-diagram/issues/515)) ([2520b77](https://github.com/yusufaf/sfn-diagram/commit/2520b77c42d99f157fa566bad8802166cf01c567))
* **mermaid:** escape colons in labels so older Mermaid can parse them ([#518](https://github.com/yusufaf/sfn-diagram/issues/518)) ([996a30b](https://github.com/yusufaf/sfn-diagram/commit/996a30b0b3e1a5c5f3d39bddce699eeec18a594b))

## [1.7.0](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.6.0...github-action-sfn-diagram-v1.7.0) (2026-10-24)


### Features

* **labels:** show ASL settings that are parsed but never drawn ([#466](https://github.com/yusufaf/sfn-diagram/issues/466)) ([baa355f](https://github.com/yusufaf/sfn-diagram/commit/baa355f6d1b399bc8d9b47de4d14c08a8fb6fa5c)), closes [#374](https://github.com/yusufaf/sfn-diagram/issues/374)
* **viewer:** follow the system color scheme and support forced-colors ([#383](https://github.com/yusufaf/sfn-diagram/issues/383)) ([#453](https://github.com/yusufaf/sfn-diagram/issues/453)) ([53b9209](https://github.com/yusufaf/sfn-diagram/commit/53b9209dbb781cfae8a041aba7811dcf22e6cdf2))


### Bug Fixes

* **cfn:** bound Fn::Sub names so a template cannot be quadratic to parse ([#352](https://github.com/yusufaf/sfn-diagram/issues/352)) ([04f0c26](https://github.com/yusufaf/sfn-diagram/commit/04f0c26af8fb4f3e1fd82e8ba1dc2fdc5d760d86))
* **cli:** accept input files that start with a byte order mark ([#500](https://github.com/yusufaf/sfn-diagram/issues/500)) ([0195868](https://github.com/yusufaf/sfn-diagram/commit/0195868a1fa4b6b9506929e17edcf539d49e6781))
* **execution:** decode every failure event's error and cause, and resume redriven states ([#429](https://github.com/yusufaf/sfn-diagram/issues/429)) ([03309d0](https://github.com/yusufaf/sfn-diagram/commit/03309d0609922cb27514dc48dcbf2fc41145bccc))
* **lint:** add the missing structural rules ([#372](https://github.com/yusufaf/sfn-diagram/issues/372)) ([#418](https://github.com/yusufaf/sfn-diagram/issues/418)) ([3593b4b](https://github.com/yusufaf/sfn-diagram/commit/3593b4bf14e3137ebf9f2412a199f53d755837ee))
* **mermaid:** keep colour values from breaking classDef lines ([#476](https://github.com/yusufaf/sfn-diagram/issues/476)) ([9b119a1](https://github.com/yusufaf/sfn-diagram/commit/9b119a1ce23ecf1c2934b3e4a8522196fe1ef683)), closes [#472](https://github.com/yusufaf/sfn-diagram/issues/472)
* **mermaid:** scope end transitions and nest Parallel/Map as composites ([#401](https://github.com/yusufaf/sfn-diagram/issues/401)) ([c5ecb87](https://github.com/yusufaf/sfn-diagram/commit/c5ecb8748d38207b0c13a031363e797ee57d6da1)), closes [#371](https://github.com/yusufaf/sfn-diagram/issues/371)
* **options:** treat an explicit undefined option as omitted ([#403](https://github.com/yusufaf/sfn-diagram/issues/403)) ([514d079](https://github.com/yusufaf/sfn-diagram/commit/514d079d8ced7cb89da492484626d97815cd0300)), closes [#367](https://github.com/yusufaf/sfn-diagram/issues/367)
* **parser:** do not connect a Fail in a Parallel branch or Map iterator to the container Next ([#400](https://github.com/yusufaf/sfn-diagram/issues/400)) ([1930738](https://github.com/yusufaf/sfn-diagram/commit/193073881fdda9cdef42248415d27bf3a9c6c9a7))
* **parser:** report choice rules and catch entries missing next ([#399](https://github.com/yusufaf/sfn-diagram/issues/399)) ([8e2f1b6](https://github.com/yusufaf/sfn-diagram/commit/8e2f1b6ab3a0de6de51557b084e840e282744ba6)), closes [#365](https://github.com/yusufaf/sfn-diagram/issues/365)
* **parser:** stop a mistyped Retry or Catch field from crashing the render ([#499](https://github.com/yusufaf/sfn-diagram/issues/499)) ([c9cc3d7](https://github.com/yusufaf/sfn-diagram/commit/c9cc3d7404d2e2daf8efe59b6408203bef20c697))
* **svg:** replace characters XML forbids so the SVG stays parseable ([#501](https://github.com/yusufaf/sfn-diagram/issues/501)) ([442ce25](https://github.com/yusufaf/sfn-diagram/commit/442ce2593d3236e8676876a0e4b15371eebf2419))


### Performance Improvements

* **binaries:** drop the aws sdk from standalone binaries ([#478](https://github.com/yusufaf/sfn-diagram/issues/478)) ([224eeda](https://github.com/yusufaf/sfn-diagram/commit/224eeda12b212a66cf49716e68c10f424fc25856))

## [1.6.0](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.5.0...github-action-sfn-diagram-v1.6.0) (2026-10-02)


### Features

* **execution:** collapse support on the execution overlay path ([#306](https://github.com/yusufaf/sfn-diagram/issues/306)) ([294aebe](https://github.com/yusufaf/sfn-diagram/commit/294aebe13fa6ff7c5fe6988a3c356e180afd4f8f))
* **execution:** replay a history as an ordered timeline ([#310](https://github.com/yusufaf/sfn-diagram/issues/310)) ([ea9f1a5](https://github.com/yusufaf/sfn-diagram/commit/ea9f1a5565e499afc90196d327be0f1333da3902))
* **html:** generateHtml accepts history and diff overlays ([#303](https://github.com/yusufaf/sfn-diagram/issues/303)) ([9bc1e3e](https://github.com/yusufaf/sfn-diagram/commit/9bc1e3e48829c0e8e6a149c89d9b73ddcb4da0a0))
* **html:** redact the raw ASL and execution payloads a document inlines ([#314](https://github.com/yusufaf/sfn-diagram/issues/314)) ([d6f91d3](https://github.com/yusufaf/sfn-diagram/commit/d6f91d3e3a046f6078561d1d5b5f6148ed615f4a))
* **parser:** honour QueryLanguage instead of duck-typing JSONata ([#292](https://github.com/yusufaf/sfn-diagram/issues/292)) ([d809869](https://github.com/yusufaf/sfn-diagram/commit/d809869d70ce38201a4b5b30005c4b88648baad8))
* **parser:** lintAsl() structured diagnostics and CLI --check ([#301](https://github.com/yusufaf/sfn-diagram/issues/301)) ([6dbf9d7](https://github.com/yusufaf/sfn-diagram/commit/6dbf9d724c64dbc1ee412e4d18c7c1de62a670b6))
* **parser:** render Arguments, Output, ItemSelector, Label on nodes ([#293](https://github.com/yusufaf/sfn-diagram/issues/293)) ([dbfd634](https://github.com/yusufaf/sfn-diagram/commit/dbfd63488d38521f30a93d72146f4970f201a305))
* **theme:** CustomTheme requires every field, blocking partial overrides ([#300](https://github.com/yusufaf/sfn-diagram/issues/300)) ([c5e4c68](https://github.com/yusufaf/sfn-diagram/commit/c5e4c68066abad8407efcebdef55380648379e66))
* **viewer:** per-container collapse with in-browser relayout ([#305](https://github.com/yusufaf/sfn-diagram/issues/305)) ([4d16e4d](https://github.com/yusufaf/sfn-diagram/commit/4d16e4d0add35f17026bbe8bd9703113862482db))
* **viewer:** per-state execution runs and payloads in the detail panel ([#312](https://github.com/yusufaf/sfn-diagram/issues/312)) ([40820a8](https://github.com/yusufaf/sfn-diagram/commit/40820a8046602d453622534feb348a1791a08cd9))


### Bug Fixes

* **diff:** diff granularity is top-level States keys only — nested states are never classified ([#299](https://github.com/yusufaf/sfn-diagram/issues/299)) ([355663e](https://github.com/yusufaf/sfn-diagram/commit/355663e7efdccc87b193b26e2192b6a3e4a8f931))
* **execution:** fail a leaf abandoned by a caught container failure ([#308](https://github.com/yusufaf/sfn-diagram/issues/308)) ([20baeac](https://github.com/yusufaf/sfn-diagram/commit/20baeacc20271acab4cdc0a5f09f0736e6f8e097))
* **parser:** wrap JSON.parse failures in AslValidationError ([#291](https://github.com/yusufaf/sfn-diagram/issues/291)) ([5f0f375](https://github.com/yusufaf/sfn-diagram/commit/5f0f37567f61ea814ffa53b92a4f7325f17e1809))


### Performance Improvements

* **html:** parse and lay out the ASL once across the HTML viewer and diff pipelines ([#302](https://github.com/yusufaf/sfn-diagram/issues/302)) ([4c1a179](https://github.com/yusufaf/sfn-diagram/commit/4c1a179441e52261e52f90ecd0d4c7d56f614017))

## [1.5.0](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.4.0...github-action-sfn-diagram-v1.5.0) (2026-09-20)


### Features

* **a11y:** accessible SVG semantics and keyboard-navigable viewer ([#222](https://github.com/yusufaf/sfn-diagram/issues/222)) ([71bfb8f](https://github.com/yusufaf/sfn-diagram/commit/71bfb8f7d75dcaf21531df88b8a13fd092a67036))
* **action:** add comment-size guard, outputs, and input parity for the GitHub Action ([#221](https://github.com/yusufaf/sfn-diagram/issues/221)) ([f97a9cd](https://github.com/yusufaf/sfn-diagram/commit/f97a9cd44a7ce0cf58a893710c1d83d2f843e0cf))
* **parser:** render Fail Error/Cause and Task timeout/heartbeat on the node ([#250](https://github.com/yusufaf/sfn-diagram/issues/250)) ([4c22f56](https://github.com/yusufaf/sfn-diagram/commit/4c22f5606ff3c90283478a7035236958251b58fe))
* **parser:** type ItemsPath and surface it on Map nodes ([#248](https://github.com/yusufaf/sfn-diagram/issues/248)) ([a986f72](https://github.com/yusufaf/sfn-diagram/commit/a986f72ccaf151afa08adfefbeeaedb481b1c679))
* **services:** detect services in every aws partition and activity arns ([#237](https://github.com/yusufaf/sfn-diagram/issues/237)) ([f5b5fcd](https://github.com/yusufaf/sfn-diagram/commit/f5b5fcdfb74e54180156842aeabe8897c5d0e6f6))
* **services:** map 30 more services to icons and label sync/callback tasks ([#252](https://github.com/yusufaf/sfn-diagram/issues/252)) ([0e7fa97](https://github.com/yusufaf/sfn-diagram/commit/0e7fa973bf914471ec1112808826c2fa914b6d86)), closes [#234](https://github.com/yusufaf/sfn-diagram/issues/234)


### Bug Fixes

* **action:** paginate the changed-files and marker-comment listings ([#216](https://github.com/yusufaf/sfn-diagram/issues/216)) ([7dfb052](https://github.com/yusufaf/sfn-diagram/commit/7dfb052f9f595dae57b8fecfbb8e0c1ca2be6ad0))
* **mermaid:** escaping, phantom marker states, and dead layout/theme options ([#212](https://github.com/yusufaf/sfn-diagram/issues/212)) ([34866bc](https://github.com/yusufaf/sfn-diagram/commit/34866bc0125d29303fdb603aa41369b487a07841))
* **parser:** keep an empty Parallel/Map connected to its Next state ([#245](https://github.com/yusufaf/sfn-diagram/issues/245)) ([e254e68](https://github.com/yusufaf/sfn-diagram/commit/e254e68e33196ef410661f28b891c19682973cc1))
* **parser:** reject non-array Choices/Catch/Retry with AslValidationError ([#238](https://github.com/yusufaf/sfn-diagram/issues/238)) ([e0e34c0](https://github.com/yusufaf/sfn-diagram/commit/e0e34c038d83d779399c028646b8b57ec0ff8bed)), closes [#169](https://github.com/yusufaf/sfn-diagram/issues/169)
* **parser:** strip JSONata delimiters from MaxConcurrency; pin the icon CDN ([#214](https://github.com/yusufaf/sfn-diagram/issues/214)) ([9ecab6f](https://github.com/yusufaf/sfn-diagram/commit/9ecab6f1576016e99a84cc44896fd1f4ac0992bf))
* **parser:** strip trailing .$ from JSONPath-mode Assign keys ([#246](https://github.com/yusufaf/sfn-diagram/issues/246)) ([e5dc41a](https://github.com/yusufaf/sfn-diagram/commit/e5dc41a2fdfb0b66707447bb8b2ae56beb2a558d)), closes [#172](https://github.com/yusufaf/sfn-diagram/issues/172)
* **text-measure:** size CJK and emoji by grapheme instead of UTF-16 unit ([#241](https://github.com/yusufaf/sfn-diagram/issues/241)) ([702ef15](https://github.com/yusufaf/sfn-diagram/commit/702ef15f0ff57c3185b6203aa3a22c180d3fd509))
* **theme:** make node and container colors follow the active theme ([#217](https://github.com/yusufaf/sfn-diagram/issues/217)) ([bcae164](https://github.com/yusufaf/sfn-diagram/commit/bcae164575e5bfd09249dc74121fb9a645c3d132))
* **theme:** raise default theme colors to meet WCAG AA contrast ([#211](https://github.com/yusufaf/sfn-diagram/issues/211)) ([b180204](https://github.com/yusufaf/sfn-diagram/commit/b1802047e00678bd9345ce6a3103e54edf3a31e5)), closes [#151](https://github.com/yusufaf/sfn-diagram/issues/151)


### Performance Improvements

* linear bfs queue in collapse and batched icon embedding ([#239](https://github.com/yusufaf/sfn-diagram/issues/239)) ([5af0bcf](https://github.com/yusufaf/sfn-diagram/commit/5af0bcf3ac315729de42f8fe787da63d46f1ebed))

## [1.4.0](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.3.2...github-action-sfn-diagram-v1.4.0) (2026-09-06)


### Features

* add GitLab merge request integration via sfn-diagram/ci ([#108](https://github.com/yusufaf/sfn-diagram/issues/108)) ([60c1e38](https://github.com/yusufaf/sfn-diagram/commit/60c1e3893a3043b3d621d1cbd4aef9ccd46f38a2))
* **parser:** surface Wait duration and Distributed Map tolerance on the node ([#117](https://github.com/yusufaf/sfn-diagram/issues/117)) ([ca62222](https://github.com/yusufaf/sfn-diagram/commit/ca62222cf9fab71d7816b4b4eabd545e894d6642))
* **viewer:** open a detail panel for the clicked edge ([#114](https://github.com/yusufaf/sfn-diagram/issues/114)) ([2176768](https://github.com/yusufaf/sfn-diagram/commit/21767687e6e507e585e307ee269d77273c94df1a))


### Bug Fixes

* **parser:** scope node ids by nesting so duplicate names stop colliding ([#122](https://github.com/yusufaf/sfn-diagram/issues/122)) ([8a258fc](https://github.com/yusufaf/sfn-diagram/commit/8a258fcef306727de23799291bc9943960b01a5c))
* **parser:** validate nested Parallel branches and Map processors ([#116](https://github.com/yusufaf/sfn-diagram/issues/116)) ([10a7462](https://github.com/yusufaf/sfn-diagram/commit/10a7462f189089d921aa5115e349cf12a20a4570))

## [1.3.2](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.3.1...github-action-sfn-diagram-v1.3.2) (2026-09-03)


### Bug Fixes

* **action:** rebuild bundle with edge identity fixes ([424ed5c](https://github.com/yusufaf/sfn-diagram/commit/424ed5c532b12dcd8618e7c75c66c6bd0738bf79))
* give graph edges a stable identity and stop the execution overlay discarding caller overrides ([796fd14](https://github.com/yusufaf/sfn-diagram/commit/796fd149ec595a18e7ab05667fb8ace5bd2fc362))
* merge record-valued options in setOptions ([541b4cf](https://github.com/yusufaf/sfn-diagram/commit/541b4cf9b0d72d914394626322e4a29e9fa4dace))

## [1.3.1](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.3.0...github-action-sfn-diagram-v1.3.1) (2026-08-31)


### Bug Fixes

* address issue [#72](https://github.com/yusufaf/sfn-diagram/issues/72) follow-ups from collapse review ([#74](https://github.com/yusufaf/sfn-diagram/issues/74)) ([0cf56ce](https://github.com/yusufaf/sfn-diagram/commit/0cf56ceb62ec10702899740ed2918523567592b5))
* three self-loop rendering bugs surfaced by [#75](https://github.com/yusufaf/sfn-diagram/issues/75) (v1.4.0 milestone) ([#86](https://github.com/yusufaf/sfn-diagram/issues/86)) ([ce23a99](https://github.com/yusufaf/sfn-diagram/commit/ce23a998bf52a84d45e9c6972225ec0740c46c0b))

## [1.3.0](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.2.1...github-action-sfn-diagram-v1.3.0) (2026-08-02)


### Features

* **parser:** render ASL Variables and Distributed Map details ([2ae20ce](https://github.com/yusufaf/sfn-diagram/commit/2ae20ced9a4a66be67ad154de8b5b07cbf13b05f))


### Bug Fixes

* **graph:** keep Distributed Map I/O satellites when hiding catch branches ([5337434](https://github.com/yusufaf/sfn-diagram/commit/533743484f9e01ea84bbe4e706d6e6f12a3f8574))

## [1.2.1](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.2.0...github-action-sfn-diagram-v1.2.1) (2026-07-25)


### Bug Fixes

* **github-action-sfn-diagram:** rebuild stale action bundle ([#38](https://github.com/yusufaf/sfn-diagram/issues/38)) ([ebb6825](https://github.com/yusufaf/sfn-diagram/commit/ebb68253b33b458e9d121e465eb9e694b774c056))

## [1.2.0](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.1.0...github-action-sfn-diagram-v1.2.0) (2026-07-18)


### Features

* readability options for large state machines ([#32](https://github.com/yusufaf/sfn-diagram/issues/32)) ([dcc5d88](https://github.com/yusufaf/sfn-diagram/commit/dcc5d881014062a50dc20d6908891bd0a6b5cca8))


### Bug Fixes

* **mermaid:** prevent silent node merge on id collision ([#31](https://github.com/yusufaf/sfn-diagram/issues/31)) ([a2b1263](https://github.com/yusufaf/sfn-diagram/commit/a2b126323bc6b267dfd3791c2b9c5ebd343700ba))


### Performance Improvements

* **parser:** use a Set for state name lookups in validateAsl ([#28](https://github.com/yusufaf/sfn-diagram/issues/28)) ([a6423f8](https://github.com/yusufaf/sfn-diagram/commit/a6423f87b2144423daa98c44911cff6f86364ac6))

## [1.1.0](https://github.com/yusufaf/sfn-diagram/compare/github-action-sfn-diagram-v1.0.0...github-action-sfn-diagram-v1.1.0) (2026-07-11)


### Features

* **github-action:** optional execution-overlay PR comment ([#23](https://github.com/yusufaf/sfn-diagram/issues/23)) ([5fd4f33](https://github.com/yusufaf/sfn-diagram/commit/5fd4f3376eeaff446495936e20bc6d5b0b25b4fc))
