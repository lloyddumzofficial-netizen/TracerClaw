# Solar icon preview

Local development uses Solar by default. To restore the original icons, set
`NEXT_PUBLIC_ICON_THEME=original` and restart the dev server. Production builds
default to the original icons. Set `NEXT_PUBLIC_ICON_THEME=solar` before a build
to opt into the experiment.

The mapping in `solar-map.txt` uses the official Iconify Solar collection. Run
`node scripts/generate-solar-icons.mjs` after editing the mapping and append
`--check` to verify the bundled data. The app renders that data through Iconify
React's offline entry point.

The same generator provides local SVG assets for native select indicators and
the standalone maintenance page.

Solar icons by [480 Design](https://www.figma.com/community/file/1166831539721848736),
distributed by [Iconify](https://icon-sets.iconify.design/solar/) under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). This preview bundles a
subset and renders it at interface-specific sizes with the surrounding text color.
