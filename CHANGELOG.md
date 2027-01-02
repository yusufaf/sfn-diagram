# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.4.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v2.3.4...sfn-diagram-v2.4.0) (2027-01-02)


### Features

* **lint:** warn about mistyped Retry and Catch fields ([#763](https://github.com/yusufaf/sfn-diagram/issues/763)) ([84d6fc5](https://github.com/yusufaf/sfn-diagram/commit/84d6fc5d52a0248e5f07124ba436dd996e41055e))


### Bug Fixes

* **cli:** match watched paths by case-insensitive key on Windows ([#779](https://github.com/yusufaf/sfn-diagram/issues/779)) ([2d81a9e](https://github.com/yusufaf/sfn-diagram/commit/2d81a9ea15815f0e25bb623793e659b9c12db9b6))
* **cli:** pick up a save made while --watch opens a new file ([#771](https://github.com/yusufaf/sfn-diagram/issues/771)) ([7ae370e](https://github.com/yusufaf/sfn-diagram/commit/7ae370edb7563ae37ef219cabe21989d0e4d2e53))
* **cli:** pick up DefinitionUri saves during glob watch startup ([#780](https://github.com/yusufaf/sfn-diagram/issues/780)) ([d2069a4](https://github.com/yusufaf/sfn-diagram/commit/d2069a4129c2e2fca8e59f3fd97555ad1ac83d8e))
* **cli:** pick up saves made while file watches open ([#776](https://github.com/yusufaf/sfn-diagram/issues/776)) ([a23015f](https://github.com/yusufaf/sfn-diagram/commit/a23015ff5f3cc77b397c3bd685b425db66719086))
* **cli:** retry missing watch targets after a file is recreated ([#775](https://github.com/yusufaf/sfn-diagram/issues/775)) ([00392ca](https://github.com/yusufaf/sfn-diagram/commit/00392ca10252d356c79c11c783b5b6eed2a168f7))
* **deps:** patch cross-spawn, glob and minimatch advisories ([#750](https://github.com/yusufaf/sfn-diagram/issues/750)) ([83c928c](https://github.com/yusufaf/sfn-diagram/commit/83c928c79e4241eba47be9fd1e699157488cb17b))
* **diff:** keep removed states visible under hide-catch ([#761](https://github.com/yusufaf/sfn-diagram/issues/761)) ([553ff78](https://github.com/yusufaf/sfn-diagram/commit/553ff78c5cda8b71dd91965089cc13fba72fab4f))
* **execution:** count an aborted Retry attempt in a state's attempts ([#760](https://github.com/yusufaf/sfn-diagram/issues/760)) ([e08cf5b](https://github.com/yusufaf/sfn-diagram/commit/e08cf5b4f7675571ea3e931291f99085733c9ae9))
* **graph:** reserve container markers before assigning ids ([#762](https://github.com/yusufaf/sfn-diagram/issues/762)) ([a869741](https://github.com/yusufaf/sfn-diagram/commit/a8697412bf14597be3c9112200a512027daf2ae6))
* **layout:** rank what follows a container after its Fail states ([#755](https://github.com/yusufaf/sfn-diagram/issues/755)) ([4bb1806](https://github.com/yusufaf/sfn-diagram/commit/4bb180623ed9ae4717e2ae270ad1986a95769413))
* **png:** probe the font paths of Fedora and Arch on linux ([#764](https://github.com/yusufaf/sfn-diagram/issues/764)) ([16455e4](https://github.com/yusufaf/sfn-diagram/commit/16455e4c67698c4cef131a095dd96bbcaa3fb040))

## [2.3.4](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v2.3.3...sfn-diagram-v2.3.4) (2026-12-22)


### Bug Fixes

* **layout:** rank a container's catch handler after the container ([#748](https://github.com/yusufaf/sfn-diagram/issues/748)) ([0462cbd](https://github.com/yusufaf/sfn-diagram/commit/0462cbdcf8e42e6e064e7de17240b640c82261e5))

## [2.3.3](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v2.3.2...sfn-diagram-v2.3.3) (2026-12-19)


### Bug Fixes

* **layout:** keep container boxes clear of their neighbours on a layer ([#742](https://github.com/yusufaf/sfn-diagram/issues/742)) ([ed40113](https://github.com/yusufaf/sfn-diagram/commit/ed401133f8546b82b5a18406a8bf43d03c7ad655)), closes [#716](https://github.com/yusufaf/sfn-diagram/issues/716)

## [2.3.2](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v2.3.1...sfn-diagram-v2.3.2) (2026-12-13)


### Bug Fixes

* move the docs site to sfn-diagram.dev ([#737](https://github.com/yusufaf/sfn-diagram/issues/737)) ([c4ec8a4](https://github.com/yusufaf/sfn-diagram/commit/c4ec8a4435a37aad3b65709fe6ff092df165caa1))

## [2.3.1](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v2.3.0...sfn-diagram-v2.3.1) (2026-12-09)


### Bug Fixes

* **cli:** render plain .asl.yaml and .asl.yml files ([#736](https://github.com/yusufaf/sfn-diagram/issues/736)) ([d516f57](https://github.com/yusufaf/sfn-diagram/commit/d516f578611adf842013fbf73365767ea2fa3615))
* **cli:** run the GitLab CI example from the npm package ([#729](https://github.com/yusufaf/sfn-diagram/issues/729)) ([5635d65](https://github.com/yusufaf/sfn-diagram/commit/5635d65ba62348c3beadb70ee3a43c868de4b809))

## [2.3.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v2.2.0...sfn-diagram-v2.3.0) (2026-12-05)


### Features

* **ci:** read .asl.yaml and .asl.yml files in comment gitlab ([#720](https://github.com/yusufaf/sfn-diagram/issues/720)) ([a51817b](https://github.com/yusufaf/sfn-diagram/commit/a51817bbe1a34d587e1976e3f2b94d49ad41b4b4))


### Bug Fixes

* **ci:** report renamed ASL files in comment gitlab ([#724](https://github.com/yusufaf/sfn-diagram/issues/724)) ([94c53be](https://github.com/yusufaf/sfn-diagram/commit/94c53be7316b213427cff8ddce4e17688df8fac4))
* **layout:** keep a looped-back Parallel's branches on one rank ([#715](https://github.com/yusufaf/sfn-diagram/issues/715)) ([0a3ce4e](https://github.com/yusufaf/sfn-diagram/commit/0a3ce4e3a32aaa441ab7e060c07e723bb8d503f1))
* **layout:** keep container boxes clear of the states around them ([#717](https://github.com/yusufaf/sfn-diagram/issues/717)) ([6f9bab0](https://github.com/yusufaf/sfn-diagram/commit/6f9bab0dd6073c2e8d8d9b8f8be9c2a3319f40da))
* **layout:** rank containers that start or end a branch ([#708](https://github.com/yusufaf/sfn-diagram/issues/708)) ([2192f81](https://github.com/yusufaf/sfn-diagram/commit/2192f81d158ddc645ba471974548a1942dc9648a))
* **layout:** rank edges into a container through one hub node ([#711](https://github.com/yusufaf/sfn-diagram/issues/711)) ([7e4d392](https://github.com/yusufaf/sfn-diagram/commit/7e4d3922c5984639247fd2b05b820832bc1674f2)), closes [#707](https://github.com/yusufaf/sfn-diagram/issues/707)
* quote bare substitution placeholders in linear time ([#726](https://github.com/yusufaf/sfn-diagram/issues/726)) ([8352af8](https://github.com/yusufaf/sfn-diagram/commit/8352af8e64fddef28d85f8b0ac94fe8ad68b5653))
* read ASL files with unquoted ${...} substitution placeholders ([#723](https://github.com/yusufaf/sfn-diagram/issues/723)) ([a2bab32](https://github.com/yusufaf/sfn-diagram/commit/a2bab32f0f890aadbd26eba4a07204ede22ac4b8))

## [2.2.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v2.1.0...sfn-diagram-v2.2.0) (2026-11-27)


### Features

* **cfn:** match a resource ID against its CDK construct path ([#683](https://github.com/yusufaf/sfn-diagram/issues/683)) ([2167143](https://github.com/yusufaf/sfn-diagram/commit/216714373525b8384d810a519c880412191854a9))
* **cli:** auto-detect YAML CloudFormation/SAM templates without --resolve-cfn ([#696](https://github.com/yusufaf/sfn-diagram/issues/696)) ([b9a57bc](https://github.com/yusufaf/sfn-diagram/commit/b9a57bc8bbd8e7260e0bc14071cb7a649ad1ea99))
* **cli:** re-render under --watch when a SAM DefinitionUri file changes ([#699](https://github.com/yusufaf/sfn-diagram/issues/699)) ([95065c3](https://github.com/yusufaf/sfn-diagram/commit/95065c3aa67400d082f013d415557d88aa874044))
* **cli:** read a CDK DefinitionBody.fromFile asset from cdk.out ([#689](https://github.com/yusufaf/sfn-diagram/issues/689)) ([949b5ca](https://github.com/yusufaf/sfn-diagram/commit/949b5cac626fbd918f73efc1652d57f35471493f))
* **cli:** read a SAM DefinitionUri file relative to the template ([#687](https://github.com/yusufaf/sfn-diagram/issues/687)) ([f9b0dd8](https://github.com/yusufaf/sfn-diagram/commit/f9b0dd808c480ab2888ec888b0dd0db6c33a4ed7))
* **cli:** render a CDK nested stack's fromFile definition ([#700](https://github.com/yusufaf/sfn-diagram/issues/700)) ([807903d](https://github.com/yusufaf/sfn-diagram/commit/807903d3f9c8afb7f426c7dfacfcac2c07132db7))
* **cli:** render every state machine in a CDK cloud assembly directory ([#694](https://github.com/yusufaf/sfn-diagram/issues/694)) ([b3ecafa](https://github.com/yusufaf/sfn-diagram/commit/b3ecafa111ccffdf884be71b8665cff88789309a))


### Bug Fixes

* **cli:** prefix every --out-dir name that is a reserved Windows device name ([#701](https://github.com/yusufaf/sfn-diagram/issues/701)) ([decc7bd](https://github.com/yusufaf/sfn-diagram/commit/decc7bdd404090784d1bba110a1df98d793230a5))
* **cli:** refuse --out-dir names that differ only in case ([#697](https://github.com/yusufaf/sfn-diagram/issues/697)) ([f1c4e64](https://github.com/yusufaf/sfn-diagram/commit/f1c4e641c9f7a3721ff51a583553cb9d0f9ee20c))

## [2.1.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v2.0.2...sfn-diagram-v2.1.0) (2026-11-21)


### Features

* **cli:** add sfn-diagram mcp server exposing render, diff and lint tools ([#670](https://github.com/yusufaf/sfn-diagram/issues/670)) ([f917820](https://github.com/yusufaf/sfn-diagram/commit/f9178200b4a6482b07114648c1810f4afd2f6ef6))
* **cli:** add sfn-diagram serve, an HTTP render server ([#673](https://github.com/yusufaf/sfn-diagram/issues/673)) ([c6a6dff](https://github.com/yusufaf/sfn-diagram/commit/c6a6dffddb8cb2626a1cd009b8dfc30ce15db51f))
* **cli:** machine-readable output for --check ([#669](https://github.com/yusufaf/sfn-diagram/issues/669)) ([55a388a](https://github.com/yusufaf/sfn-diagram/commit/55a388aa38dc19cf764c7174208c7f971ce09613))
* **cli:** refuse foreign Host and Origin requests on a loopback serve ([#679](https://github.com/yusufaf/sfn-diagram/issues/679)) ([dd69f5a](https://github.com/yusufaf/sfn-diagram/commit/dd69f5a091e61c32c501bfade02ba3e8e0652285))


### Bug Fixes

* **cli:** embed third-party licence notices in the standalone binaries ([#662](https://github.com/yusufaf/sfn-diagram/issues/662)) ([b8b3044](https://github.com/yusufaf/sfn-diagram/commit/b8b30448590a9811028cfa9112e1e80929f99520))
* **icons:** embed icon urls that contain an ampersand ([#681](https://github.com/yusufaf/sfn-diagram/issues/681)) ([6c238f3](https://github.com/yusufaf/sfn-diagram/commit/6c238f31ddb50f9576b0344e6f574da9ab40393b))
* **icons:** fetch only rendered &lt;image&gt; hrefs when embedding icons ([#671](https://github.com/yusufaf/sfn-diagram/issues/671)) ([22dde37](https://github.com/yusufaf/sfn-diagram/commit/22dde3782bb1b718cadadc567f972c6cd963c688))


### Performance Improvements

* **cli:** render png once per serve request ([#682](https://github.com/yusufaf/sfn-diagram/issues/682)) ([2932d39](https://github.com/yusufaf/sfn-diagram/commit/2932d39dc8e765e83c528d6aa84b1de7c25c20de))

## [2.0.2](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v2.0.1...sfn-diagram-v2.0.2) (2026-11-15)


### Bug Fixes

* **html:** keep the dagre and d3 licence notices in the inlined relayout bundle ([#655](https://github.com/yusufaf/sfn-diagram/issues/655)) ([a683bdd](https://github.com/yusufaf/sfn-diagram/commit/a683bdd1ce135e861effd096095b849e441522bc))


### Performance Improvements

* **svg:** draw edge paths without d3-shape ([#621](https://github.com/yusufaf/sfn-diagram/issues/621)) ([922d1af](https://github.com/yusufaf/sfn-diagram/commit/922d1afeabe470f717a2cfad2dda8c5e4300560b))

## [2.0.1](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v2.0.0...sfn-diagram-v2.0.1) (2026-11-14)


### Bug Fixes

* **deps:** update dependency minimatch to v11 [security] ([#633](https://github.com/yusufaf/sfn-diagram/issues/633)) ([3815766](https://github.com/yusufaf/sfn-diagram/commit/381576647a6a5fb2a517dcfed41a2890fa57a73b))

## [2.0.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v1.10.0...sfn-diagram-v2.0.0) (2026-11-09)


### ⚠ BREAKING CHANGES

* see https://sfn.yusufaf.dev/upgrading-to-v2/ for before-and-after code for every change in this release.
* **docker:** the Docker image is based on node:24-alpine; Dockerfiles built FROM it install packages with apk instead of apt-get, and glibc-only binaries no longer run in it.
* **html:** import generateHtml, generateHtmlAsync, generateViewerUpdate and the execution-HTML wrappers from sfn-diagram/html. generateDiagram, generateFromAwsResponse and SfnDiagramGenerator.generate throw for format 'html'.
* `buildViewerContent` and `resolveViewerTheme` are no longer exported from `sfn-diagram`, and `ViewerUpdate.relayoutModel` is typed `unknown`; use `generateViewerUpdate` for viewer content and pass `relayoutModel` through unchanged.
* **svg:** SVG marker ids are prefixed by default (`sfn-<hash>-arrowhead-<type>`), so CSS or scripts that reference `#arrowhead-*` stop matching. Pass `idPrefix: ''` for bare ids.
* **execution:** `ExecutionStateStatus` and `TimelineEntryStatus` gain `aborted`, and `ExecutionMetadataSummary` gains a required `aborted` list. A branch or iteration stopped by another's failure, and every state still open when an execution is stopped, now report `aborted` instead of `failed`. Add a case or a `default:` branch to exhaustive switches.
* **layout:** `LayoutCache` exposes only `clear()` and `stats()`; `get`, `set` and `keyFor` are gone, and an SVG, HTML or PNG render rejects a cache `createLayoutCache` did not make. `StateNode.type` is now `NodeType` and `GraphEdge.type` is required.
* `DiagramOptions.pngQuality` is removed, so `exportPng` and `PngExporter` no longer accept it; it never affected PNG output. Use `PngExportOptions.scale` to control PNG resolution.
* `DiagramOptions.width` and `height` are removed; they never affected output. Size the SVG with CSS (its `viewBox` scales freely), or use `PngExportOptions.scale` for PNG resolution.
* **png:** the html-to-image PNG engine and its node-html-to-image peer are removed. Drop engine: 'html-to-image' and ConvertParams.height and uninstall node-html-to-image; resvg renders every PNG.
* sfn-diagram ships ES modules only and drops main and typesVersions. CommonJS callers on Node 22.12+ keep calling require(); Jest users add sfn-diagram to transformIgnorePatterns; TypeScript projects need moduleResolution node16/nodenext/bundler, and CommonJS output needs TS 5.8+ with module nodenext or node20.
* sfn-diagram requires Node.js >= 22.12.0; upgrade from Node 20.

### Features

* **execution:** distinguish an aborted state from a failed one ([#606](https://github.com/yusufaf/sfn-diagram/issues/606)) ([a5626f0](https://github.com/yusufaf/sfn-diagram/commit/a5626f0f9ccbdcf90af671a2fbc8d66ec7a23ffe))
* **html:** add the sfn-diagram/html subpath ([#616](https://github.com/yusufaf/sfn-diagram/issues/616)) ([b79be1c](https://github.com/yusufaf/sfn-diagram/commit/b79be1c51ad178b055eaf92cc49d368980f25acf))
* **html:** move the interactive viewer out of the root entry ([#619](https://github.com/yusufaf/sfn-diagram/issues/619)) ([af42f4c](https://github.com/yusufaf/sfn-diagram/commit/af42f4caefad24529571d9bea264cf10a381759e))
* **svg:** prefix marker ids uniquely by default ([#612](https://github.com/yusufaf/sfn-diagram/issues/612)) ([d87e2dd](https://github.com/yusufaf/sfn-diagram/commit/d87e2dd8815b59db72a8b621b52dcf0eb65e9788))


### Performance Improvements

* **viewer:** minify the inlined viewer controller ([#620](https://github.com/yusufaf/sfn-diagram/issues/620)) ([ffc2988](https://github.com/yusufaf/sfn-diagram/commit/ffc2988d8395a5fb64c54a9feef774d51371c739))


### Documentation

* publish the 2.0 migration guide and compatibility policy ([#624](https://github.com/yusufaf/sfn-diagram/issues/624)) ([4adf9bf](https://github.com/yusufaf/sfn-diagram/commit/4adf9bf79eeb2f7207e749327610fd2ea07465ae))


### Code Refactoring

* **layout:** narrow LayoutCache and define the layout engine contract ([#604](https://github.com/yusufaf/sfn-diagram/issues/604)) ([ee5a254](https://github.com/yusufaf/sfn-diagram/commit/ee5a254fb91c6006d97b732fc36c064e251bd689))
* **png:** remove the html-to-image engine ([#601](https://github.com/yusufaf/sfn-diagram/issues/601)) ([aca9c8b](https://github.com/yusufaf/sfn-diagram/commit/aca9c8b9788de809a69090b4e2a6a8d4354810d7))
* remove the deprecated DiagramOptions.width and height ([#602](https://github.com/yusufaf/sfn-diagram/issues/602)) ([65ad4e1](https://github.com/yusufaf/sfn-diagram/commit/65ad4e1c26586fae14e1217bdb901b3fd4ac0d0a))
* remove the no-op DiagramOptions.pngQuality ([#603](https://github.com/yusufaf/sfn-diagram/issues/603)) ([c141123](https://github.com/yusufaf/sfn-diagram/commit/c141123097f071ba861558f36a42cfac67abd372))
* stop exporting viewer internals from the package root ([#614](https://github.com/yusufaf/sfn-diagram/issues/614)) ([5906a16](https://github.com/yusufaf/sfn-diagram/commit/5906a16600ec6574fa4ba069e5a495227d0a720c))


### Build System

* **docker:** move the image to Alpine Linux ([#622](https://github.com/yusufaf/sfn-diagram/issues/622)) ([6aceba8](https://github.com/yusufaf/sfn-diagram/commit/6aceba83ef12bd096026320d790bb903236ddc54))
* raise engines.node to &gt;=22.12.0 ([#598](https://github.com/yusufaf/sfn-diagram/issues/598)) ([18ebc93](https://github.com/yusufaf/sfn-diagram/commit/18ebc93c04cc17afbbfa7dd9e9187793aa5d37bb))
* ship ESM only ([#600](https://github.com/yusufaf/sfn-diagram/issues/600)) ([0c1762f](https://github.com/yusufaf/sfn-diagram/commit/0c1762fc9c995a3f860ba218440ba193269a1102))

## [1.10.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v1.9.1...sfn-diagram-v1.10.0) (2026-10-31)


### Features

* **cli:** warn about unknown config keys ([#567](https://github.com/yusufaf/sfn-diagram/issues/567)) ([e9da831](https://github.com/yusufaf/sfn-diagram/commit/e9da831b15a8b5c0b98a95c400b0423e62fa1d4b))
* export package.json and the config schema ([#559](https://github.com/yusufaf/sfn-diagram/issues/559)) ([d5baa1f](https://github.com/yusufaf/sfn-diagram/commit/d5baa1f81bdacdd44569d3a87a9b5b3920df8c2a))
* **mermaid:** honour diagram options in diff and execution output ([#563](https://github.com/yusufaf/sfn-diagram/issues/563)) ([27ad93d](https://github.com/yusufaf/sfn-diagram/commit/27ad93d965605b60b5ea5511798039e7d4828d28))
* narrow generateDiagram's return type by format ([#560](https://github.com/yusufaf/sfn-diagram/issues/560)) ([5ae35f3](https://github.com/yusufaf/sfn-diagram/commit/5ae35f34fdc7a903fe30d71770de4f51fdf0f342))
* **svg:** add an idPrefix option for marker ids ([#565](https://github.com/yusufaf/sfn-diagram/issues/565)) ([6d4c6b7](https://github.com/yusufaf/sfn-diagram/commit/6d4c6b72ef80a2f87eeb87816a32b03388cd15e3))


### Bug Fixes

* **docker:** drop npm from the image, rebuild it weekly and scan it ([#587](https://github.com/yusufaf/sfn-diagram/issues/587)) ([5240952](https://github.com/yusufaf/sfn-diagram/commit/5240952946026e431aafe7c27d2cbfff1876913b))
* **types:** keep the core type declarations free of the optional AWS SDK ([#557](https://github.com/yusufaf/sfn-diagram/issues/557)) ([7c04f2d](https://github.com/yusufaf/sfn-diagram/commit/7c04f2d9d8bbc627119c1c40c37b543a42d1955a))

## [1.9.1](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v1.9.0...sfn-diagram-v1.9.1) (2026-10-25)


### Bug Fixes

* **cli:** print the --diff summary once under --follow, not every tick ([#520](https://github.com/yusufaf/sfn-diagram/issues/520)) ([600026f](https://github.com/yusufaf/sfn-diagram/commit/600026f3d6c8658dbc2a2f27f1eb084d46632eab))
* find the start state by its node id, not the StartAt name ([#515](https://github.com/yusufaf/sfn-diagram/issues/515)) ([2520b77](https://github.com/yusufaf/sfn-diagram/commit/2520b77c42d99f157fa566bad8802166cf01c567))
* **mermaid:** escape colons in labels so older Mermaid can parse them ([#518](https://github.com/yusufaf/sfn-diagram/issues/518)) ([996a30b](https://github.com/yusufaf/sfn-diagram/commit/996a30b0b3e1a5c5f3d39bddce699eeec18a594b))
* **png:** refuse a scale too large for memory instead of crashing ([#519](https://github.com/yusufaf/sfn-diagram/issues/519)) ([c0b9ab3](https://github.com/yusufaf/sfn-diagram/commit/c0b9ab31db78a78c387cf44f0e983df10f63c74d))

## [1.9.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v1.8.0...sfn-diagram-v1.9.0) (2026-10-24)


### Features

* **cli:** add --preserve-tree to mirror input layout under --out-dir ([#328](https://github.com/yusufaf/sfn-diagram/issues/328)) ([#447](https://github.com/yusufaf/sfn-diagram/issues/447)) ([4014ab8](https://github.com/yusufaf/sfn-diagram/commit/4014ab8c6f91247119d81c468b26909ae02e5c9b))
* **cli:** add --redact-fields and --no-raw-state for html output ([#448](https://github.com/yusufaf/sfn-diagram/issues/448)) ([8f76aa0](https://github.com/yusufaf/sfn-diagram/commit/8f76aa039683abda0f2dde41a41f9640709be3df))
* **cli:** add --scale and --load-system-fonts for png output ([#446](https://github.com/yusufaf/sfn-diagram/issues/446)) ([b363c22](https://github.com/yusufaf/sfn-diagram/commit/b363c229c7c821fdb66f6437f76bedd1a58fb886))
* **cli:** allow --diff and --execution together with --format html ([#439](https://github.com/yusufaf/sfn-diagram/issues/439)) ([1bf0079](https://github.com/yusufaf/sfn-diagram/commit/1bf00794e3ff18e3be527e7b1b65f5da8a2e4082))
* **cli:** let comment gitlab read a commentGitlab config block ([#326](https://github.com/yusufaf/sfn-diagram/issues/326)) ([#451](https://github.com/yusufaf/sfn-diagram/issues/451)) ([39d0cf9](https://github.com/yusufaf/sfn-diagram/commit/39d0cf959888320e281721c69123276164f8b0cb))
* **config:** accept override maps in the config file and publish its JSON Schema ([#471](https://github.com/yusufaf/sfn-diagram/issues/471)) ([f3c475d](https://github.com/yusufaf/sfn-diagram/commit/f3c475dc6a46664d6752d28efafdd67a6df963c6))
* **labels:** show ASL settings that are parsed but never drawn ([#466](https://github.com/yusufaf/sfn-diagram/issues/466)) ([baa355f](https://github.com/yusufaf/sfn-diagram/commit/baa355f6d1b399bc8d9b47de4d14c08a8fb6fa5c)), closes [#374](https://github.com/yusufaf/sfn-diagram/issues/374)
* **png:** add loadSystemFonts and skip the system font scan by default ([#362](https://github.com/yusufaf/sfn-diagram/issues/362)) ([a726ac4](https://github.com/yusufaf/sfn-diagram/commit/a726ac49c9d00b94e593d117403730b3802a4be4))
* **png:** deprecate the html-to-image engine ahead of its removal in 2.0 ([#477](https://github.com/yusufaf/sfn-diagram/issues/477)) ([2739f8a](https://github.com/yusufaf/sfn-diagram/commit/2739f8a17d6f281f5ac07fa39d8a99f873c43ec5)), closes [#385](https://github.com/yusufaf/sfn-diagram/issues/385)
* **terraform:** extract ASL from aws_sfn_state_machine resources ([#424](https://github.com/yusufaf/sfn-diagram/issues/424)) ([0a699e6](https://github.com/yusufaf/sfn-diagram/commit/0a699e626d71e4c4edeef1c65e0ed826a7164351))
* **viewer:** export the diagram as png from the toolbar ([#318](https://github.com/yusufaf/sfn-diagram/issues/318)) ([#458](https://github.com/yusufaf/sfn-diagram/issues/458)) ([8d3c1b2](https://github.com/yusufaf/sfn-diagram/commit/8d3c1b2189e67f0b7e83dd4de86ac000deb86586))
* **viewer:** follow the system color scheme and support forced-colors ([#383](https://github.com/yusufaf/sfn-diagram/issues/383)) ([#453](https://github.com/yusufaf/sfn-diagram/issues/453)) ([53b9209](https://github.com/yusufaf/sfn-diagram/commit/53b9209dbb781cfae8a041aba7811dcf22e6cdf2))


### Bug Fixes

* **cfn:** apply DefinitionSubstitutions to every definition form ([#423](https://github.com/yusufaf/sfn-diagram/issues/423)) ([85b13e3](https://github.com/yusufaf/sfn-diagram/commit/85b13e33e18533ed1a9209ff7b3d6568334ee743))
* **cfn:** bound Fn::Sub names so a template cannot be quadratic to parse ([#352](https://github.com/yusufaf/sfn-diagram/issues/352)) ([04f0c26](https://github.com/yusufaf/sfn-diagram/commit/04f0c26af8fb4f3e1fd82e8ba1dc2fdc5d760d86))
* **cfn:** recognise AWS::Serverless::StateMachine resources ([#420](https://github.com/yusufaf/sfn-diagram/issues/420)) ([ccf0e43](https://github.com/yusufaf/sfn-diagram/commit/ccf0e430fa053f0c7f6fb960759a528cb9f30d28))
* **cli:** accept input files that start with a byte order mark ([#500](https://github.com/yusufaf/sfn-diagram/issues/500)) ([0195868](https://github.com/yusufaf/sfn-diagram/commit/0195868a1fa4b6b9506929e17edcf539d49e6781))
* **cli:** bring comment gitlab to parity with the main cli parser ([#428](https://github.com/yusufaf/sfn-diagram/issues/428)) ([9c01454](https://github.com/yusufaf/sfn-diagram/commit/9c0145458e6cedaa553fc93282b6c790e66a1e0e)), closes [#382](https://github.com/yusufaf/sfn-diagram/issues/382)
* **execution:** carry overlay colour and opacity to arrowheads and labels ([#415](https://github.com/yusufaf/sfn-diagram/issues/415)) ([60e26e7](https://github.com/yusufaf/sfn-diagram/commit/60e26e7036cf9c13c62b3e6c0f758fc4f675a3f7)), closes [#370](https://github.com/yusufaf/sfn-diagram/issues/370)
* **execution:** decode every failure event's error and cause, and resume redriven states ([#429](https://github.com/yusufaf/sfn-diagram/issues/429)) ([03309d0](https://github.com/yusufaf/sfn-diagram/commit/03309d0609922cb27514dc48dcbf2fc41145bccc))
* **lint:** add the missing structural rules ([#372](https://github.com/yusufaf/sfn-diagram/issues/372)) ([#418](https://github.com/yusufaf/sfn-diagram/issues/418)) ([3593b4b](https://github.com/yusufaf/sfn-diagram/commit/3593b4bf14e3137ebf9f2412a199f53d755837ee))
* **mermaid:** keep colour values from breaking classDef lines ([#476](https://github.com/yusufaf/sfn-diagram/issues/476)) ([9b119a1](https://github.com/yusufaf/sfn-diagram/commit/9b119a1ce23ecf1c2934b3e4a8522196fe1ef683)), closes [#472](https://github.com/yusufaf/sfn-diagram/issues/472)
* **mermaid:** scope end transitions and nest Parallel/Map as composites ([#401](https://github.com/yusufaf/sfn-diagram/issues/401)) ([c5ecb87](https://github.com/yusufaf/sfn-diagram/commit/c5ecb8748d38207b0c13a031363e797ee57d6da1)), closes [#371](https://github.com/yusufaf/sfn-diagram/issues/371)
* **options:** deprecate the no-op width and height options ([#407](https://github.com/yusufaf/sfn-diagram/issues/407)) ([c7a3051](https://github.com/yusufaf/sfn-diagram/commit/c7a30510b2052386e51f0e3142c395465a87e3c5)), closes [#322](https://github.com/yusufaf/sfn-diagram/issues/322)
* **options:** treat an explicit undefined option as omitted ([#403](https://github.com/yusufaf/sfn-diagram/issues/403)) ([514d079](https://github.com/yusufaf/sfn-diagram/commit/514d079d8ced7cb89da492484626d97815cd0300)), closes [#367](https://github.com/yusufaf/sfn-diagram/issues/367)
* **parser:** do not connect a Fail in a Parallel branch or Map iterator to the container Next ([#400](https://github.com/yusufaf/sfn-diagram/issues/400)) ([1930738](https://github.com/yusufaf/sfn-diagram/commit/193073881fdda9cdef42248415d27bf3a9c6c9a7))
* **parser:** report choice rules and catch entries missing next ([#399](https://github.com/yusufaf/sfn-diagram/issues/399)) ([8e2f1b6](https://github.com/yusufaf/sfn-diagram/commit/8e2f1b6ab3a0de6de51557b084e840e282744ba6)), closes [#365](https://github.com/yusufaf/sfn-diagram/issues/365)
* **parser:** stop a mistyped Retry or Catch field from crashing the render ([#499](https://github.com/yusufaf/sfn-diagram/issues/499)) ([c9cc3d7](https://github.com/yusufaf/sfn-diagram/commit/c9cc3d7404d2e2daf8efe59b6408203bef20c697))
* **svg:** cap edge labels and reserve their space in layout ([#369](https://github.com/yusufaf/sfn-diagram/issues/369)) ([#412](https://github.com/yusufaf/sfn-diagram/issues/412)) ([4768e19](https://github.com/yusufaf/sfn-diagram/commit/4768e19792df3cc1154dd0358295c4a2b0e4d805))
* **svg:** emit no-break space as a numeric character reference ([#461](https://github.com/yusufaf/sfn-diagram/issues/461)) ([961cab0](https://github.com/yusufaf/sfn-diagram/commit/961cab020a865677c9b9624c808389e46751e5ea)), closes [#459](https://github.com/yusufaf/sfn-diagram/issues/459)
* **svg:** render edgeStyle 'orthogonal' as right-angled paths ([#404](https://github.com/yusufaf/sfn-diagram/issues/404)) ([71862f0](https://github.com/yusufaf/sfn-diagram/commit/71862f0611b6d9e964b5678ebeda8528152af594))
* **svg:** replace characters XML forbids so the SVG stays parseable ([#501](https://github.com/yusufaf/sfn-diagram/issues/501)) ([442ce25](https://github.com/yusufaf/sfn-diagram/commit/442ce2593d3236e8676876a0e4b15371eebf2419))
* **svg:** truncate node names that overflow their node ([#368](https://github.com/yusufaf/sfn-diagram/issues/368)) ([#409](https://github.com/yusufaf/sfn-diagram/issues/409)) ([e57ffbe](https://github.com/yusufaf/sfn-diagram/commit/e57ffbe6e48e7849c6765cd97b75d61a7ebcac5f))
* **types:** accept all documented ASL fields in definition types ([#402](https://github.com/yusufaf/sfn-diagram/issues/402)) ([ca8bd66](https://github.com/yusufaf/sfn-diagram/commit/ca8bd6691fcf201c6183e9e7a7728136b9c9f282))
* **viewer:** serialize the svg download as xml so no-break spaces stay valid ([#464](https://github.com/yusufaf/sfn-diagram/issues/464)) ([59c3bb5](https://github.com/yusufaf/sfn-diagram/commit/59c3bb5642e38c675951d3fffca8a4ee983bfc39)), closes [#462](https://github.com/yusufaf/sfn-diagram/issues/462)


### Performance Improvements

* **binaries:** drop the aws sdk from standalone binaries ([#478](https://github.com/yusufaf/sfn-diagram/issues/478)) ([224eeda](https://github.com/yusufaf/sfn-diagram/commit/224eeda12b212a66cf49716e68c10f424fc25856))
* **cli:** reuse one layout cache across --watch and --follow re-renders ([#438](https://github.com/yusufaf/sfn-diagram/issues/438)) ([395540e](https://github.com/yusufaf/sfn-diagram/commit/395540ea71d1582f79293233f8725f079409669f))
* **layout:** accept a layout cache in the remaining entry points ([#363](https://github.com/yusufaf/sfn-diagram/issues/363)) ([08466d6](https://github.com/yusufaf/sfn-diagram/commit/08466d6231e08b8fea7dc12707242d37824f1626))
* **layout:** route shared catch handler edges along a side lane ([#419](https://github.com/yusufaf/sfn-diagram/issues/419)) ([548044e](https://github.com/yusufaf/sfn-diagram/commit/548044ef927568af0c0f428de236696b5b9c5c0f))

## [1.8.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v1.7.0...sfn-diagram-v1.8.0) (2026-10-02)


### Features

* **cli:** expose the remaining DiagramOptions as flags ([#324](https://github.com/yusufaf/sfn-diagram/issues/324)) ([f8c73b8](https://github.com/yusufaf/sfn-diagram/commit/f8c73b8fe8e620056cbd966af6d6d4e3c6e027e4))
* **cli:** follow a running execution with --execution &lt;arn&gt; --follow ([#343](https://github.com/yusufaf/sfn-diagram/issues/343)) ([a16331d](https://github.com/yusufaf/sfn-diagram/commit/a16331dda3969aab96eefa7a02ec6cfe32592f96))
* **cli:** re-render on file change with --watch ([#344](https://github.com/yusufaf/sfn-diagram/issues/344)) ([206f70a](https://github.com/yusufaf/sfn-diagram/commit/206f70a2322658f4c69a75596ee38f9aa10162df))
* **cli:** render a live state machine with --from-aws ([#342](https://github.com/yusufaf/sfn-diagram/issues/342)) ([bab14cc](https://github.com/yusufaf/sfn-diagram/commit/bab14cc4f9d10ed4869bcdbc98b1c0b826546a97))
* **cli:** render several inputs into --out-dir, with glob support ([#329](https://github.com/yusufaf/sfn-diagram/issues/329)) ([e458bc2](https://github.com/yusufaf/sfn-diagram/commit/e458bc241057aadd39d73e02b449eab82314eb83))
* **cli:** support a sfn-diagram.config.* file and --config ([#327](https://github.com/yusufaf/sfn-diagram/issues/327)) ([3e4ff98](https://github.com/yusufaf/sfn-diagram/commit/3e4ff98dbcfa4668dc6cad063e468b5e909591fc))
* **execution:** collapse support on the execution overlay path ([#306](https://github.com/yusufaf/sfn-diagram/issues/306)) ([294aebe](https://github.com/yusufaf/sfn-diagram/commit/294aebe13fa6ff7c5fe6988a3c356e180afd4f8f))
* **execution:** replay a history as an ordered timeline ([#310](https://github.com/yusufaf/sfn-diagram/issues/310)) ([ea9f1a5](https://github.com/yusufaf/sfn-diagram/commit/ea9f1a5565e499afc90196d327be0f1333da3902))
* **html:** generateHtml accepts history and diff overlays ([#303](https://github.com/yusufaf/sfn-diagram/issues/303)) ([9bc1e3e](https://github.com/yusufaf/sfn-diagram/commit/9bc1e3e48829c0e8e6a149c89d9b73ddcb4da0a0))
* **html:** redact the raw ASL and execution payloads a document inlines ([#314](https://github.com/yusufaf/sfn-diagram/issues/314)) ([d6f91d3](https://github.com/yusufaf/sfn-diagram/commit/d6f91d3e3a046f6078561d1d5b5f6148ed615f4a))
* **parser:** honour QueryLanguage instead of duck-typing JSONata ([#292](https://github.com/yusufaf/sfn-diagram/issues/292)) ([d809869](https://github.com/yusufaf/sfn-diagram/commit/d809869d70ce38201a4b5b30005c4b88648baad8))
* **parser:** lintAsl() structured diagnostics and CLI --check ([#301](https://github.com/yusufaf/sfn-diagram/issues/301)) ([6dbf9d7](https://github.com/yusufaf/sfn-diagram/commit/6dbf9d724c64dbc1ee412e4d18c7c1de62a670b6))
* **parser:** render Arguments, Output, ItemSelector, Label on nodes ([#293](https://github.com/yusufaf/sfn-diagram/issues/293)) ([dbfd634](https://github.com/yusufaf/sfn-diagram/commit/dbfd63488d38521f30a93d72146f4970f201a305))
* **theme:** CustomTheme requires every field, blocking partial overrides ([#300](https://github.com/yusufaf/sfn-diagram/issues/300)) ([c5e4c68](https://github.com/yusufaf/sfn-diagram/commit/c5e4c68066abad8407efcebdef55380648379e66))
* **viewer:** deep-link the selected state or edge through location.hash ([#315](https://github.com/yusufaf/sfn-diagram/issues/315)) ([f0a3ed3](https://github.com/yusufaf/sfn-diagram/commit/f0a3ed3a9ac6a8b22a8d0ea23ecdc0199c0c1856))
* **viewer:** download the SVG and copy the Mermaid from the toolbar ([#316](https://github.com/yusufaf/sfn-diagram/issues/316)) ([945c20b](https://github.com/yusufaf/sfn-diagram/commit/945c20bdf1d75125eda7dd70bc60a14ac1f53dff))
* **viewer:** execution playback controls ([#311](https://github.com/yusufaf/sfn-diagram/issues/311)) ([da446e4](https://github.com/yusufaf/sfn-diagram/commit/da446e483796c7a71abea6c28d8bf63051851edf))
* **viewer:** per-container collapse with in-browser relayout ([#305](https://github.com/yusufaf/sfn-diagram/issues/305)) ([4d16e4d](https://github.com/yusufaf/sfn-diagram/commit/4d16e4d0add35f17026bbe8bd9703113862482db))
* **viewer:** per-state execution runs and payloads in the detail panel ([#312](https://github.com/yusufaf/sfn-diagram/issues/312)) ([40820a8](https://github.com/yusufaf/sfn-diagram/commit/40820a8046602d453622534feb348a1791a08cd9))
* **viewer:** pinch to zoom on a touch screen ([#319](https://github.com/yusufaf/sfn-diagram/issues/319)) ([bbe6ed7](https://github.com/yusufaf/sfn-diagram/commit/bbe6ed7453681207d0ebe556d31996f89306377c))


### Bug Fixes

* **cli:** consolidate usage errors onto exit code 2 and document the convention ([#325](https://github.com/yusufaf/sfn-diagram/issues/325)) ([d1be4fd](https://github.com/yusufaf/sfn-diagram/commit/d1be4fd2bd83fde9ef9f892688f0bc1f0081ed59))
* **diff:** diff granularity is top-level States keys only — nested states are never classified ([#299](https://github.com/yusufaf/sfn-diagram/issues/299)) ([355663e](https://github.com/yusufaf/sfn-diagram/commit/355663e7efdccc87b193b26e2192b6a3e4a8f931))
* **execution:** fail a leaf abandoned by a caught container failure ([#308](https://github.com/yusufaf/sfn-diagram/issues/308)) ([20baeac](https://github.com/yusufaf/sfn-diagram/commit/20baeacc20271acab4cdc0a5f09f0736e6f8e097))
* **parser:** wrap JSON.parse failures in AslValidationError ([#291](https://github.com/yusufaf/sfn-diagram/issues/291)) ([5f0f375](https://github.com/yusufaf/sfn-diagram/commit/5f0f37567f61ea814ffa53b92a4f7325f17e1809))


### Performance Improvements

* **html:** parse and lay out the ASL once across the HTML viewer and diff pipelines ([#302](https://github.com/yusufaf/sfn-diagram/issues/302)) ([4c1a179](https://github.com/yusufaf/sfn-diagram/commit/4c1a179441e52261e52f90ecd0d4c7d56f614017))
* **layout:** memoize dagre layout behind an opt-in cache ([#349](https://github.com/yusufaf/sfn-diagram/issues/349)) ([5370bd1](https://github.com/yusufaf/sfn-diagram/commit/5370bd130dda7ac7155ffc77412127325626261a))

## [1.7.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v1.6.1...sfn-diagram-v1.7.0) (2026-09-20)


### Features

* **a11y:** accessible SVG semantics and keyboard-navigable viewer ([#222](https://github.com/yusufaf/sfn-diagram/issues/222)) ([71bfb8f](https://github.com/yusufaf/sfn-diagram/commit/71bfb8f7d75dcaf21531df88b8a13fd092a67036))
* **action:** add comment-size guard, outputs, and input parity for the GitHub Action ([#221](https://github.com/yusufaf/sfn-diagram/issues/221)) ([f97a9cd](https://github.com/yusufaf/sfn-diagram/commit/f97a9cd44a7ce0cf58a893710c1d83d2f843e0cf))
* **parser:** render Fail Error/Cause and Task timeout/heartbeat on the node ([#250](https://github.com/yusufaf/sfn-diagram/issues/250)) ([4c22f56](https://github.com/yusufaf/sfn-diagram/commit/4c22f5606ff3c90283478a7035236958251b58fe))
* **parser:** type ItemsPath and surface it on Map nodes ([#248](https://github.com/yusufaf/sfn-diagram/issues/248)) ([a986f72](https://github.com/yusufaf/sfn-diagram/commit/a986f72ccaf151afa08adfefbeeaedb481b1c679))
* **png:** render PNG with @resvg/resvg-js instead of headless Chrome ([#226](https://github.com/yusufaf/sfn-diagram/issues/226)) ([2f43edc](https://github.com/yusufaf/sfn-diagram/commit/2f43edc5eaa05c4a9160a96828572435ed6d12e9))
* **services:** detect services in every aws partition and activity arns ([#237](https://github.com/yusufaf/sfn-diagram/issues/237)) ([f5b5fcd](https://github.com/yusufaf/sfn-diagram/commit/f5b5fcdfb74e54180156842aeabe8897c5d0e6f6))
* **services:** map 30 more services to icons and label sync/callback tasks ([#252](https://github.com/yusufaf/sfn-diagram/issues/252)) ([0e7fa97](https://github.com/yusufaf/sfn-diagram/commit/0e7fa973bf914471ec1112808826c2fa914b6d86)), closes [#234](https://github.com/yusufaf/sfn-diagram/issues/234)
* **vscode:** add a configuration contribution for theme, layout, icons, and auto-preview ([#219](https://github.com/yusufaf/sfn-diagram/issues/219)) ([f7b3008](https://github.com/yusufaf/sfn-diagram/commit/f7b30083e5eb0172b167eb6d114a04afd792aae3))
* **vscode:** render the interactive viewer instead of a static svg ([#223](https://github.com/yusufaf/sfn-diagram/issues/223)) ([1a95972](https://github.com/yusufaf/sfn-diagram/commit/1a95972c04b11cdbea211d2a7ecd16d92c86c89e))


### Bug Fixes

* **ci:** reject non-core release tags in the docker workflow ([#137](https://github.com/yusufaf/sfn-diagram/issues/137)) ([fefea29](https://github.com/yusufaf/sfn-diagram/commit/fefea2932299cb49af92475bb529f5f0a7edbc7b))
* **cli:** let --collapse target a state name that contains a comma ([#254](https://github.com/yusufaf/sfn-diagram/issues/254)) ([8768e67](https://github.com/yusufaf/sfn-diagram/commit/8768e67b3abff3d9766fc7227e215a37640cafa6))
* **cli:** print help instead of hanging on a bare TTY invocation ([#208](https://github.com/yusufaf/sfn-diagram/issues/208)) ([53b7ef0](https://github.com/yusufaf/sfn-diagram/commit/53b7ef0b48d01fda3fd87376f4f77f7068c14d3c))
* **docker:** make --format png work in the published image ([#229](https://github.com/yusufaf/sfn-diagram/issues/229)) ([91d9307](https://github.com/yusufaf/sfn-diagram/commit/91d930738c5bbeb8c7752481a0a5262814e88032))
* **html:** pass merged options to the viewer edge data ([#240](https://github.com/yusufaf/sfn-diagram/issues/240)) ([7dcc389](https://github.com/yusufaf/sfn-diagram/commit/7dcc38937c9202dc72a1cd673a5188b0da9db050))
* **layout:** give a container a minimum width that fits its header ([#139](https://github.com/yusufaf/sfn-diagram/issues/139)) ([8d14dd6](https://github.com/yusufaf/sfn-diagram/commit/8d14dd6bf002a90a1a48593e70cd7530f0dbd0dd))
* **layout:** include nested containers when computing container bounds ([#209](https://github.com/yusufaf/sfn-diagram/issues/209)) ([8af5a07](https://github.com/yusufaf/sfn-diagram/commit/8af5a07f0ec6eb800dc0b8ec904d206348c91bbd))
* **layout:** route container edges off the box's actual entry/exit side ([#213](https://github.com/yusufaf/sfn-diagram/issues/213)) ([18afab4](https://github.com/yusufaf/sfn-diagram/commit/18afab41ba42c6fc14ef096c8078b26ac99fbaf8))
* **mermaid:** escaping, phantom marker states, and dead layout/theme options ([#212](https://github.com/yusufaf/sfn-diagram/issues/212)) ([34866bc](https://github.com/yusufaf/sfn-diagram/commit/34866bc0125d29303fdb603aa41369b487a07841))
* **parser:** keep an empty Parallel/Map connected to its Next state ([#245](https://github.com/yusufaf/sfn-diagram/issues/245)) ([e254e68](https://github.com/yusufaf/sfn-diagram/commit/e254e68e33196ef410661f28b891c19682973cc1))
* **parser:** reject non-array Choices/Catch/Retry with AslValidationError ([#238](https://github.com/yusufaf/sfn-diagram/issues/238)) ([e0e34c0](https://github.com/yusufaf/sfn-diagram/commit/e0e34c038d83d779399c028646b8b57ec0ff8bed)), closes [#169](https://github.com/yusufaf/sfn-diagram/issues/169)
* **parser:** strip JSONata delimiters from MaxConcurrency; pin the icon CDN ([#214](https://github.com/yusufaf/sfn-diagram/issues/214)) ([9ecab6f](https://github.com/yusufaf/sfn-diagram/commit/9ecab6f1576016e99a84cc44896fd1f4ac0992bf))
* **parser:** strip trailing .$ from JSONPath-mode Assign keys ([#246](https://github.com/yusufaf/sfn-diagram/issues/246)) ([e5dc41a](https://github.com/yusufaf/sfn-diagram/commit/e5dc41a2fdfb0b66707447bb8b2ae56beb2a558d)), closes [#172](https://github.com/yusufaf/sfn-diagram/issues/172)
* **svg-renderer:** place edge labels on the drawn path, not on a control point ([#210](https://github.com/yusufaf/sfn-diagram/issues/210)) ([9815204](https://github.com/yusufaf/sfn-diagram/commit/9815204e86c16ab148214269a554b58491e3ed54))
* **svg-renderer:** set font-family on every text element ([#207](https://github.com/yusufaf/sfn-diagram/issues/207)) ([b938553](https://github.com/yusufaf/sfn-diagram/commit/b938553fc94905d2cfbba30f4a52ab0c1f8e62cb))
* **text-measure:** size CJK and emoji by grapheme instead of UTF-16 unit ([#241](https://github.com/yusufaf/sfn-diagram/issues/241)) ([702ef15](https://github.com/yusufaf/sfn-diagram/commit/702ef15f0ff57c3185b6203aa3a22c180d3fd509))
* **theme:** make node and container colors follow the active theme ([#217](https://github.com/yusufaf/sfn-diagram/issues/217)) ([bcae164](https://github.com/yusufaf/sfn-diagram/commit/bcae164575e5bfd09249dc74121fb9a645c3d132))
* **theme:** raise default theme colors to meet WCAG AA contrast ([#211](https://github.com/yusufaf/sfn-diagram/issues/211)) ([b180204](https://github.com/yusufaf/sfn-diagram/commit/b1802047e00678bd9345ce6a3103e54edf3a31e5)), closes [#151](https://github.com/yusufaf/sfn-diagram/issues/151)
* **viewer:** drop the detail panel to a bottom sheet below 640px ([#247](https://github.com/yusufaf/sfn-diagram/issues/247)) ([771204b](https://github.com/yusufaf/sfn-diagram/commit/771204b8f6b58b1fc3c60599f81da9776b177468))
* **viewer:** stop wheel zoom hijacking page scroll and enable touch pan ([#244](https://github.com/yusufaf/sfn-diagram/issues/244)) ([ccff42a](https://github.com/yusufaf/sfn-diagram/commit/ccff42ad691f8b6a1f217ba1905de190a7b976ff))
* **vscode:** debounce edits and patch the viewer instead of rebuilding it ([#227](https://github.com/yusufaf/sfn-diagram/issues/227)) ([06ae3f3](https://github.com/yusufaf/sfn-diagram/commit/06ae3f3b63b5b1a2219ce84c33e9d9a984615aa9))


### Performance Improvements

* linear bfs queue in collapse and batched icon embedding ([#239](https://github.com/yusufaf/sfn-diagram/issues/239)) ([5af0bcf](https://github.com/yusufaf/sfn-diagram/commit/5af0bcf3ac315729de42f8fe787da63d46f1ebed))
* **text-measure:** memoize estimateTextWidth on text and font size ([#243](https://github.com/yusufaf/sfn-diagram/issues/243)) ([760f9f9](https://github.com/yusufaf/sfn-diagram/commit/760f9f992a7c49d3e759387d8abdf95bad72cc08)), closes [#185](https://github.com/yusufaf/sfn-diagram/issues/185)
* **viewer:** debounce the search box before running the highlight pass ([#249](https://github.com/yusufaf/sfn-diagram/issues/249)) ([46ac195](https://github.com/yusufaf/sfn-diagram/commit/46ac19563132f580b3896a70bcab7fd79e8dd9af))

## [1.6.1](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v1.6.0...sfn-diagram-v1.6.1) (2026-09-06)


### Bug Fixes

* **cli:** run when the bin is invoked through a symlink ([#132](https://github.com/yusufaf/sfn-diagram/issues/132)) ([7e838a4](https://github.com/yusufaf/sfn-diagram/commit/7e838a421ef71f9a7a953d706155a9f67e687ec2)), closes [#131](https://github.com/yusufaf/sfn-diagram/issues/131)

## [1.6.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v1.5.1...sfn-diagram-v1.6.0) (2026-09-06)


### Features

* add GitLab merge request integration via sfn-diagram/ci ([#108](https://github.com/yusufaf/sfn-diagram/issues/108)) ([60c1e38](https://github.com/yusufaf/sfn-diagram/commit/60c1e3893a3043b3d621d1cbd4aef9ccd46f38a2))
* **cli:** ship standalone binaries for linux, macos, and windows ([#126](https://github.com/yusufaf/sfn-diagram/issues/126)) ([dab19ce](https://github.com/yusufaf/sfn-diagram/commit/dab19ce5aa4a714e87d987e790cef77c741bebd3)), closes [#123](https://github.com/yusufaf/sfn-diagram/issues/123)
* **parser:** surface Wait duration and Distributed Map tolerance on the node ([#117](https://github.com/yusufaf/sfn-diagram/issues/117)) ([ca62222](https://github.com/yusufaf/sfn-diagram/commit/ca62222cf9fab71d7816b4b4eabd545e894d6642))
* **viewer:** open a detail panel for the clicked edge ([#114](https://github.com/yusufaf/sfn-diagram/issues/114)) ([2176768](https://github.com/yusufaf/sfn-diagram/commit/21767687e6e507e585e307ee269d77273c94df1a))


### Bug Fixes

* address code review findings on gallery, sitemap, and scripts ([9689acf](https://github.com/yusufaf/sfn-diagram/commit/9689acf3f7828edba92a8a0947329791ed5435c3))
* **jsr:** add the missing ./ci export to jsr.json ([#115](https://github.com/yusufaf/sfn-diagram/issues/115)) ([44e1a15](https://github.com/yusufaf/sfn-diagram/commit/44e1a155236e9930d44f2127c4c54a1673dd009d))
* **layout:** keep a container's header inside the gap left for it ([#120](https://github.com/yusufaf/sfn-diagram/issues/120)) ([5d5e67a](https://github.com/yusufaf/sfn-diagram/commit/5d5e67a5359bc60e194bbdf2e881683beeec69e5))
* **parser:** scope node ids by nesting so duplicate names stop colliding ([#122](https://github.com/yusufaf/sfn-diagram/issues/122)) ([8a258fc](https://github.com/yusufaf/sfn-diagram/commit/8a258fcef306727de23799291bc9943960b01a5c))
* **parser:** validate nested Parallel branches and Map processors ([#116](https://github.com/yusufaf/sfn-diagram/issues/116)) ([10a7462](https://github.com/yusufaf/sfn-diagram/commit/10a7462f189089d921aa5115e349cf12a20a4570))

## [1.5.1](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v1.5.0...sfn-diagram-v1.5.1) (2026-09-03)


### Bug Fixes

* **docker:** copy scripts/ into the build stage ([0ef1e9d](https://github.com/yusufaf/sfn-diagram/commit/0ef1e9d9c92d23fcb4551c184c6093d2762f14dd))
* **docker:** copy scripts/ into the build stage ([c2ec329](https://github.com/yusufaf/sfn-diagram/commit/c2ec32912518b4acf8556f4779ca1b0a04dcd7e9))

## [1.5.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v1.4.1...sfn-diagram-v1.5.0) (2026-09-03)


### Features

* **svg-renderer:** emit data-edge-id on edge paths ([84d0b61](https://github.com/yusufaf/sfn-diagram/commit/84d0b61cf41a7d59e3b1bd55d80843098ea03c63))
* **svg-renderer:** emit data-edge-id on rendered edge paths ([4042b47](https://github.com/yusufaf/sfn-diagram/commit/4042b47c93734277292d242a71fdad4fa56e7de3)), closes [#93](https://github.com/yusufaf/sfn-diagram/issues/93)


### Bug Fixes

* **execution:** match caller bare edge-override keys structurally-safely ([91ad4bd](https://github.com/yusufaf/sfn-diagram/commit/91ad4bd8c30f61ce398f2e2bc5b1fe5231b1a01b))
* **execution:** merge caller override maps instead of replacing them ([4410dc2](https://github.com/yusufaf/sfn-diagram/commit/4410dc2b78707cdf7ee2798b20859843ee93d56d))
* give graph edges a stable identity and stop the execution overlay discarding caller overrides ([796fd14](https://github.com/yusufaf/sfn-diagram/commit/796fd149ec595a18e7ab05667fb8ace5bd2fc362))
* **index:** merge record-valued options in setOptions ([fc03cd9](https://github.com/yusufaf/sfn-diagram/commit/fc03cd99e18b132585010662d6e13c10ec6e16c0)), closes [#84](https://github.com/yusufaf/sfn-diagram/issues/84)
* **layout:** fan stacked self-loops into nested arcs ([242471b](https://github.com/yusufaf/sfn-diagram/commit/242471b8dc3a0606c28b4143b6bff6b6d2ad2493))
* **layout:** route parallel edges as distinct dagre edges ([7188069](https://github.com/yusufaf/sfn-diagram/commit/71880698c787ff0ce2a4319fb5a740a83613a15b))
* merge record-valued options in setOptions ([541b4cf](https://github.com/yusufaf/sfn-diagram/commit/541b4cf9b0d72d914394626322e4a29e9fa4dace))
* **parser:** give every graph edge a stable unique id ([9045b12](https://github.com/yusufaf/sfn-diagram/commit/9045b124a9f3784e7c97096f7527dd67471edb42))
* **svg-renderer:** key edge overrides by edge id with legacy fallback ([848ba62](https://github.com/yusufaf/sfn-diagram/commit/848ba62f0160a620f675d5016afb2e29cce3750b))
* **svg-renderer:** stagger LR self-loop labels by max sibling width ([6db9e6d](https://github.com/yusufaf/sfn-diagram/commit/6db9e6ded972b13413e2615315523713b2b6c1f9))
* **svg-renderer:** stagger LR self-loop labels by max sibling width ([7a9528a](https://github.com/yusufaf/sfn-diagram/commit/7a9528a0f7cfc28fd12da3fb854e5379d144830b)), closes [#92](https://github.com/yusufaf/sfn-diagram/issues/92)
* **svg-renderer:** stagger nested self-loop labels by loop index ([68cc059](https://github.com/yusufaf/sfn-diagram/commit/68cc059317e729657ff3f7585b0cc4500be332eb))

## [1.4.1](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v1.4.0...sfn-diagram-v1.4.1) (2026-09-01)


### Bug Fixes

* **jsr:** move DOM lib triple-slash directive out of published sources ([#88](https://github.com/yusufaf/sfn-diagram/issues/88)) ([36d3f2e](https://github.com/yusufaf/sfn-diagram/commit/36d3f2e5ee17a9ea9867724762579bdcb5e8b1af))

## [1.4.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v1.3.0...sfn-diagram-v1.4.0) (2026-08-31)


### Features

* add the &lt;sfn-diagram&gt; framework-agnostic custom element ([#69](https://github.com/yusufaf/sfn-diagram/issues/69)) ([92b08fd](https://github.com/yusufaf/sfn-diagram/commit/92b08fd3685d8bd09690b7b5fedca1ae75097a56))
* collapse Parallel/Map containers into placeholder nodes before layout ([#70](https://github.com/yusufaf/sfn-diagram/issues/70)) ([945df70](https://github.com/yusufaf/sfn-diagram/commit/945df70e7adc312b8b09b9cdfaf00051d8359946))
* **playground:** serve at custom domain root instead of /sfn-diagram/ ([7313ee9](https://github.com/yusufaf/sfn-diagram/commit/7313ee948cf166021c781a5d40cd25ca5152dc12))
* **viewer:** add a minimap for navigating large diagrams ([#66](https://github.com/yusufaf/sfn-diagram/issues/66)) ([9a82e83](https://github.com/yusufaf/sfn-diagram/commit/9a82e83472e7e9b765e6223ae1c6357f494b91f7))
* **viewer:** add state search and click-a-state detail panel ([#56](https://github.com/yusufaf/sfn-diagram/issues/56)) ([446b52f](https://github.com/yusufaf/sfn-diagram/commit/446b52f54aaba042cf731783fbf3fc77e03b8b5f))


### Bug Fixes

* address issue [#72](https://github.com/yusufaf/sfn-diagram/issues/72) follow-ups from collapse review ([#74](https://github.com/yusufaf/sfn-diagram/issues/74)) ([0cf56ce](https://github.com/yusufaf/sfn-diagram/commit/0cf56ceb62ec10702899740ed2918523567592b5))
* **playground:** align toolbar dropdowns ([#64](https://github.com/yusufaf/sfn-diagram/issues/64)) ([861eeee](https://github.com/yusufaf/sfn-diagram/commit/861eeeec888b3800a72ce7285e604a469b02b942))
* **test:** isolate perf tests from the puppeteer suite ([#65](https://github.com/yusufaf/sfn-diagram/issues/65)) ([b2ffe4e](https://github.com/yusufaf/sfn-diagram/commit/b2ffe4e04db3aa15460fde6d40631fb4e959a1d2)), closes [#50](https://github.com/yusufaf/sfn-diagram/issues/50)
* three self-loop rendering bugs surfaced by [#75](https://github.com/yusufaf/sfn-diagram/issues/75) (v1.4.0 milestone) ([#86](https://github.com/yusufaf/sfn-diagram/issues/86)) ([ce23a99](https://github.com/yusufaf/sfn-diagram/commit/ce23a998bf52a84d45e9c6972225ec0740c46c0b))
* two v1.4.1 milestone bugs (self-loop routing, diff nodeOverrides merge) ([#80](https://github.com/yusufaf/sfn-diagram/issues/80)) ([ef5fd90](https://github.com/yusufaf/sfn-diagram/commit/ef5fd908913cd146548e8bd2aca0c40d601f9d3f)), closes [#76](https://github.com/yusufaf/sfn-diagram/issues/76)

## [1.3.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v1.2.0...sfn-diagram-v1.3.0) (2026-08-02)


### Features

* **cli:** add --diff, --execution and icon flags ([cc15e37](https://github.com/yusufaf/sfn-diagram/commit/cc15e379e3913e46db72e5dca2b2ace274d4bf82))
* **parser:** render ASL Variables and Distributed Map details ([2ae20ce](https://github.com/yusufaf/sfn-diagram/commit/2ae20ced9a4a66be67ad154de8b5b07cbf13b05f))


### Bug Fixes

* **graph:** keep Distributed Map I/O satellites when hiding catch branches ([5337434](https://github.com/yusufaf/sfn-diagram/commit/533743484f9e01ea84bbe4e706d6e6f12a3f8574))

## [1.2.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v1.1.1...sfn-diagram-v1.2.0) (2026-08-01)

**No functional changes to the `sfn-diagram` package.** This version was cut alongside the first npm release of the companion [`sfn-diagram-react`](https://www.npmjs.com/package/sfn-diagram-react) wrapper; the release tooling attributed part of that work to the core package as well.


### Documentation

* add framework usage snippets for Svelte, Vue, Solid, Angular, and Astro ([#45](https://github.com/yusufaf/sfn-diagram/issues/45)) ([5a02f8a](https://github.com/yusufaf/sfn-diagram/commit/5a02f8a))

## [1.1.1](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v1.1.0...sfn-diagram-v1.1.1) (2026-07-25)


### Bug Fixes

* **ci:** anchor docker tag regex and gate job to sfn-diagram releases ([#36](https://github.com/yusufaf/sfn-diagram/issues/36)) ([c93b84f](https://github.com/yusufaf/sfn-diagram/commit/c93b84f01a8e897fb9d7739e66dcc96ec17055ff))
* **github-action-sfn-diagram:** rebuild stale action bundle ([#38](https://github.com/yusufaf/sfn-diagram/issues/38)) ([ebb6825](https://github.com/yusufaf/sfn-diagram/commit/ebb68253b33b458e9d121e465eb9e694b774c056))

## [1.1.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v1.0.0...sfn-diagram-v1.1.0) (2026-07-25)


### Features

* improve edge label sizing with per-character width heuristic ([2c03d08](https://github.com/yusufaf/sfn-diagram/commit/2c03d088a97077c94ea84938e8da60cfdbbfac60))


### Bug Fixes

* **deps:** bump js-yaml and postcss to patch newly-flagged vulns ([d342114](https://github.com/yusufaf/sfn-diagram/commit/d34211403b38761ce38af5aa312b62e77b6929bd))
* **deps:** bump transitive deps to patch DoS/host-confusion vulns ([67d23c2](https://github.com/yusufaf/sfn-diagram/commit/67d23c2301bd162c368e435a1613f6f07860d9ea))

## [1.0.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v0.7.0...sfn-diagram-v1.0.0) (2026-07-18)


### ⚠ BREAKING CHANGES

* **deps:** PNG export now requires node-html-to-image ^6.0.0, which requires Node >=22.12.0.

### Features

* **cfn:** accept CloudFormation/SAM/CDK templates as input ([#33](https://github.com/yusufaf/sfn-diagram/issues/33)) ([e485fe1](https://github.com/yusufaf/sfn-diagram/commit/e485fe1be24eb0bedcdee095c61ac33fdb43b91e))
* readability options for large state machines ([#32](https://github.com/yusufaf/sfn-diagram/issues/32)) ([dcc5d88](https://github.com/yusufaf/sfn-diagram/commit/dcc5d881014062a50dc20d6908891bd0a6b5cca8))


### Bug Fixes

* **deps:** require node-html-to-image v6 to clear handlebars CVEs ([#27](https://github.com/yusufaf/sfn-diagram/issues/27)) ([eca8118](https://github.com/yusufaf/sfn-diagram/commit/eca811871f9cf0dc49176894c54bd0cbcfbe2e2b))
* **mermaid:** prevent silent node merge on id collision ([#31](https://github.com/yusufaf/sfn-diagram/issues/31)) ([a2b1263](https://github.com/yusufaf/sfn-diagram/commit/a2b126323bc6b267dfd3791c2b9c5ebd343700ba))


### Performance Improvements

* **parser:** use a Set for state name lookups in validateAsl ([#28](https://github.com/yusufaf/sfn-diagram/issues/28)) ([a6423f8](https://github.com/yusufaf/sfn-diagram/commit/a6423f87b2144423daa98c44911cff6f86364ac6))

## [0.7.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v0.6.0...sfn-diagram-v0.7.0) (2026-07-10)


### Features

* **aws:** add fetchExecutionHistory helper on sfn-diagram/aws subpath ([#21](https://github.com/yusufaf/sfn-diagram/issues/21)) ([6123c2a](https://github.com/yusufaf/sfn-diagram/commit/6123c2a22a4d618978c92ec71e2a66fa4f753fd0))
* execution overlay — render a real run onto the diagram ([#19](https://github.com/yusufaf/sfn-diagram/issues/19)) ([8ce3d82](https://github.com/yusufaf/sfn-diagram/commit/8ce3d82da6b834bc63ddbcd5b7078fe9bcca0024))
* **github-action:** optional execution-overlay PR comment ([#23](https://github.com/yusufaf/sfn-diagram/issues/23)) ([5fd4f33](https://github.com/yusufaf/sfn-diagram/commit/5fd4f3376eeaff446495936e20bc6d5b0b25b4fc))
* **github-action:** render colour-highlighted mermaid diff on PRs ([70c81c9](https://github.com/yusufaf/sfn-diagram/commit/70c81c9d90f2069aeeb4dd800d28b87a761334ce))
* **mermaid:** add generateMermaidDiff for highlighted diff diagrams ([0cc5f26](https://github.com/yusufaf/sfn-diagram/commit/0cc5f26ce94a3d524125b21590a041e0136aeb67))
* **vscode:** add execution overlay preview ([#22](https://github.com/yusufaf/sfn-diagram/issues/22)) ([80799ec](https://github.com/yusufaf/sfn-diagram/commit/80799ec3893b390c95d86dbf2032e21c9282e3af))


### Bug Fixes

* **github-action:** avoid Marketplace name collision with mirror repo ([#17](https://github.com/yusufaf/sfn-diagram/issues/17)) ([279cdf1](https://github.com/yusufaf/sfn-diagram/commit/279cdf1193a11e79432b70b56a59858cf8ace83b))
* **github-action:** stop monorepo from being detected as the action ([#18](https://github.com/yusufaf/sfn-diagram/issues/18)) ([166b0cd](https://github.com/yusufaf/sfn-diagram/commit/166b0cde9e1acd964d6577de810c8b3a2be7dfdb))

## [0.6.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v0.5.1...sfn-diagram-v0.6.0) (2026-07-08)


### Features

* **parser:** expand Choice condition operator labels ([913a0dc](https://github.com/yusufaf/sfn-diagram/commit/913a0dcfe60d74dbdbcfe17bdb038e9cf77a4e56))
* **parser:** support JSONata query language ([33a7642](https://github.com/yusufaf/sfn-diagram/commit/33a764249d23c813f41988b0f456ee0ca08ff5ba))
* **parser:** support JSONata query language ([73a10d2](https://github.com/yusufaf/sfn-diagram/commit/73a10d252aada9bf6fb0799efc4307730c9f44f1))
* **renderer:** render Retry policies as labelled self-loops ([4fd29fd](https://github.com/yusufaf/sfn-diagram/commit/4fd29fdbc4e5b374a2962538838304e36a96abb3))


### Bug Fixes

* **diff:** compare states with an order-insensitive structural equality ([713f0e3](https://github.com/yusufaf/sfn-diagram/commit/713f0e39f6efedfc481cd7c52d9051ac5bedabb9))
* **layout:** correct NaN dimensions for Map/Parallel container edges ([b3519a7](https://github.com/yusufaf/sfn-diagram/commit/b3519a7d29c4988f196162687fb67bb4b7b1cf17))
* **parser:** honor includeComments option for node labels ([ab20933](https://github.com/yusufaf/sfn-diagram/commit/ab2093344094cb8867c30f2c81ca430c0654cbc4))
* **parser:** render Distributed Map ItemProcessor states ([6e29e6c](https://github.com/yusufaf/sfn-diagram/commit/6e29e6cd215bbeab005a29de0c8e9bd65432c44c))

## [0.5.1](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v0.5.0...sfn-diagram-v0.5.1) (2026-07-06)


### Bug Fixes

* **react:** declare core devDependency and drop stale ts-expect-error ([37c1c3e](https://github.com/yusufaf/sfn-diagram/commit/37c1c3e382bda48d58aa1f4ff4ca6f6b474f9571))
* **vscode:** re-render preview on layout/theme change ([bf68996](https://github.com/yusufaf/sfn-diagram/commit/bf689966c5b950a79d281575df6f20b1b4c1ebb3))

## [0.5.0](https://github.com/yusufaf/sfn-diagram/compare/sfn-diagram-v0.4.1...sfn-diagram-v0.5.0) (2026-06-28)


### Features

* add generateDiff API and GitHub Action for PR diagram previews ([c1a193b](https://github.com/yusufaf/sfn-diagram/commit/c1a193b7a3091ce17d529cbea57e5621a9a5e257))
* **playground:** add Preview component with tests ([208b693](https://github.com/yusufaf/sfn-diagram/commit/208b6936baace69f59584acffba88c6d2262389d))
* **playground:** add sample ASL definitions ([bf3e16b](https://github.com/yusufaf/sfn-diagram/commit/bf3e16bd1efe6821afba6a175ce7a3de38ed47fb))
* **playground:** add Toolbar and Editor components ([2ea2fa6](https://github.com/yusufaf/sfn-diagram/commit/2ea2fa63f31b37a18dfb5a3707c902146bffaef9))
* **playground:** scaffold vite + react project ([42b1b4c](https://github.com/yusufaf/sfn-diagram/commit/42b1b4c2438c9a31fd4e20b3eefe1b7a17310895))
* **playground:** wire up App root, styles, and dev tooling ([d81462e](https://github.com/yusufaf/sfn-diagram/commit/d81462e26c82ed05dceebacd85d4f3199ce2dc35))
* **react:** add sfn-diagram-react package and monorepo setup ([62ffad0](https://github.com/yusufaf/sfn-diagram/commit/62ffad09e66af218c9fa68d4b4575852dd025468))
* **svg-renderer:** make core DOM-free for browser and edge runtimes ([5ed1333](https://github.com/yusufaf/sfn-diagram/commit/5ed1333c29cf4c9dc7c999662638811a6d7b4b5d))
* **vscode:** add Step Functions Diagram VS Code extension ([a8c7008](https://github.com/yusufaf/sfn-diagram/commit/a8c700893ec1eb1f0ca5f9f4ced65f44a04f362c))


### Bug Fixes

* **ci:** add playground to pnpm workspace and use workspace:* protocol ([067658e](https://github.com/yusufaf/sfn-diagram/commit/067658e3efc5aa141de444f4784d67b78ada9923))
* **types:** add nodeOverrides to DEFAULT_DIAGRAM_OPTIONS to satisfy Required&lt;&gt; ([da06a70](https://github.com/yusufaf/sfn-diagram/commit/da06a7000ed86b2f9311bfe741b3f4f32ccac874))
* **vscode:** open file picker when no active editor instead of showing error ([5b31a7e](https://github.com/yusufaf/sfn-diagram/commit/5b31a7ec0a387a0f58efcb7db84ee7efb201afb8))


### Performance Improvements

* eliminate O(n^2) scans in parser, layout, and SVG renderer ([85c89de](https://github.com/yusufaf/sfn-diagram/commit/85c89de9daa0a72bf99efc492396d5a608da4906))

## [0.4.1](https://github.com/yusufaf/sfn-diagram/compare/v0.4.0...v0.4.1) (2026-05-23)


### Bug Fixes

* drop leading ./ from bin path ([88b2b42](https://github.com/yusufaf/sfn-diagram/commit/88b2b4205cd2b8542932cd939ee865122e5e815a))

## [0.4.0](https://github.com/yusufaf/sfn-diagram/compare/v0.3.0...v0.4.0) (2026-05-23)


### Features

* add CLI entrypoint and docker image ([5768018](https://github.com/yusufaf/sfn-diagram/commit/57680181fb041f8044ad0a2c5caf09bf774710b0))

## [Unreleased]

## [0.3.0] - 2026-05-02

### Added
- New `sfn-diagram/png` sub-path entry point for PNG export — import `exportPng` and `PngExporter` from `sfn-diagram/png`

### Changed
- `exportPng` and `PngExporter` moved from the main `sfn-diagram` entry to `sfn-diagram/png` — users who only need SVG or Mermaid output no longer pay the Puppeteer install cost
- Replaced `d3` umbrella package with direct `d3-selection` and `d3-shape` sub-package imports for reliable tree-shaking
- Removed unused `mermaid` package from dependencies

## [0.2.0] - 2026-01-31

### Added
- Initial implementation of sfn-diagram library
- SVG diagram generation using D3.js and Dagre layout engine
- Mermaid syntax code generation for state diagrams
- PNG export functionality with configurable quality and transparency
- AWS SDK integration via `generateFromAwsResponse()` function
- Support for all ASL state types:
  - Pass: Data transformation states
  - Task: Lambda, Activity, and service integration states
  - Choice: Conditional branching logic
  - Wait: Time-based delays
  - Succeed: Successful termination states
  - Fail: Error termination states
  - Parallel: Concurrent branch execution
  - Map: Array iteration states
- AWS light and dark themes with customization support
- Configurable graph layouts: top-bottom (TB), left-right (LR), right-left (RL), bottom-top (BT)
- Multiple edge path styles: curved, straight, orthogonal
- Function-based API for simple usage patterns
- Class-based API (`SfnDiagramGenerator`) with fluent interface
- Full TypeScript type definitions with zero `any` types
- Comprehensive JSDoc documentation for public API
- Dual ESM/CJS module format support
- Node.js-only package optimized for server-side rendering
- AWS service icons for Task states (opt-in via `showIcons` option)
  - Support for 30+ AWS services (Lambda, DynamoDB, S3, SQS, SNS, ECS, etc.)
  - Configurable icon positioning (left, top, right)
  - Customizable icon size
  - Custom icon resolver support for user-provided icon URLs
  - Icons sourced from jsDelivr CDN (aws-icons package)
  - Automatic service detection from ARN patterns:
    - Direct service ARNs (e.g., `arn:aws:lambda:...`)
    - Service integration ARNs (e.g., `arn:aws:states:::lambda:invoke`)
    - SDK integration ARNs (e.g., `arn:aws:states:::aws-sdk:dynamodb:getItem`)
  - Graceful fallback for unsupported services
- ASL validation with helpful error messages for missing/invalid fields

### Documentation
- Comprehensive README with installation, usage examples, and API reference
- Contributing guidelines with code style standards
- MIT License

## [0.1.1] - 2025-12-25

### Added
- Package validation tools: publint and @arethetypeswrong/cli
- Module format compatibility tests for ESM/CJS
- Automated validation in CI/CD and prepublish lifecycle
- Validation scripts: `validate`, `validate:publint`, `validate:types`

### Fixed
- ESLint configuration now properly ignores dist/ folder during linting
- PNG exporter tests timeout increased to 10s to handle headless browser initialization
- GitHub Actions workflow now uses NPM_TOKEN for npm registry authentication
- Package.json type declaration paths now use stable names (index.d.ts, index.d.cts) via tsdown `hash: false` option
- Package.json exports now use correct "default" key for conditional exports
- Repository URL now uses git+ prefix per npm best practices

### Changed
- Bumped ESLint from v8 to v9
- Disabled tsdown filename hashing for predictable build outputs
- Added prepublishOnly hook to ensure validation before publishing

## [0.1.0] - 2025-12-06

### Added
- Initial release

[Unreleased]: https://github.com/yusufaf/sfn-diagram/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/yusufaf/sfn-diagram/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/yusufaf/sfn-diagram/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/yusufaf/sfn-diagram/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/yusufaf/sfn-diagram/releases/tag/v0.1.0
