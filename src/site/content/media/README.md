# Files for the content in code

Images and documents that `src/site/content/` refers to with
`mediaFile('name.webp', { alt: '…' })`. The content loader uploads each one to
the media library once (it is found again by name, folder and size) and puts
its id in the entry. Every image needs `alt` text describing what it shows, or
`decorative: true`. See docs/CONTENT-FROM-CODE.md.
