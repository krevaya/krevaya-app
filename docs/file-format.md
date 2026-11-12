# The backup file

File › Save a backup file writes one JSON file, named `<title>.krevaya.json`. It holds a design, every
photo and sound the design uses, and pictures of how the editor draws it. Designs › Open a backup turns
the file back into a design on any Krevaya server, or in a guest's browser.

The format is open. If you're writing a program that reads these files, this page is the contract.

```json
{
  "kind": "krevaya-app/design",
  "version": 1,
  "title": "Spring market flyer",
  "doc": { "pages": [], "settings": {} },
  "files": { "/media/u/3f/photo.jpg": "data:image/jpeg;base64,..." },
  "previews": { "pages": [] }
}
```

| Field | What it holds |
| --- | --- |
| `kind` | Always `krevaya-app/design`. Anything else isn't a backup. |
| `version` | `1`. It goes up only if a change would break a program that reads version 1. |
| `title` | The design's name. |
| `doc` | The design itself. |
| `files` | The photos and sounds the design uses. |
| `previews` | Pictures of the design. Optional; files saved before this was added don't have it. |

A reader should ignore fields it doesn't know, so new optional ones can be added without a new version.

## The design: `doc`

`doc.pages` is the list of pages, and `doc.settings.audio` the sounds on the timeline. Each page has an
`id`, a `width` and `height`, a `background` and its `elements` from back to front.

Every element has an `id`, a `type` (`text`, `shape`, `line`, `image` or `svg`), a box (`x`, `y`, `width`,
`height`, measured from the page's top left corner), a `rotation` in degrees around the box's center, and
an `opacity` from 0 to 1. The rest depends on the type: a text element has its words, font and effect, a
photo its crop and filters, and so on.

[`frontend/src/doc/schema.ts`](../frontend/src/doc/schema.ts) lists every field, and
[`backend/app/docmodel.py`](../backend/app/docmodel.py) is the server's copy of the same shape.

## Photos and sounds: `files`

Inside `doc`, a photo or sound is named by a `src` string. `files` maps each of those strings to the file
itself as a data URL, so the backup needs nothing from the server that made it.

A `src` with no entry in `files` is a link the editor couldn't download when the backup was made, such as
a stock photo whose host doesn't share its files. Built-in sounds have a `preset` and no `src`.

## Pictures: `previews`

A program that reads a backup may not draw everything the editor can: a text effect, a curved headline, a
masked photo, one of the icon sets. The pictures let it show the design exactly anyway. It can rebuild
the parts it understands and use the picture for the rest.

```json
{
  "pages": [
    {
      "id": "p_8c1f",
      "scale": 2,
      "full": "data:image/png;base64,...",
      "background": "data:image/webp;base64,...",
      "elements": {
        "e_41aa": { "src": "data:image/png;base64,...", "x": 96, "y": 120.5, "w": 640, "h": 212 }
      }
    }
  ]
}
```

There's one entry per page, in page order.

| Field | What it holds |
| --- | --- |
| `id` | The page's `id` in `doc.pages`. |
| `scale` | Picture pixels per page unit. The long side of the page comes out at 2160 pixels, up to 4 for small pages. |
| `full` | The whole page as the editor draws it. |
| `background` | The page with nothing on it. Left out when the background is one flat color, which `doc` already gives. |
| `elements` | A picture of each visible element, by element `id`. |

An element's picture is that element alone on a clear background, with its rotation, opacity, shadow,
effects, crop and filters already applied. It's cropped to what the element paints **inside the page**,
and `x`, `y`, `w`, `h` say where that crop sits, in page units from the page's top left corner. To place
it, draw the picture into that box with no rotation. Stacking the element pictures over the background in
`doc` order gives the same picture as `full`, apart from blend modes.

Elements that are hidden, or that paint nothing on the page, have no entry.

Pictures are PNG, except photos (and pages with photos), which are WebP to keep the file small. A browser
that can't write WebP writes PNG, so read the type from the data URL and don't assume one.

Opening a backup in Krevaya never reads `previews`. They're only there for other programs.
