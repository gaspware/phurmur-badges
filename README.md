# Badges for Phurmur

Badges for what members have done, on their profiles and beside their names on posts. An official extension for [Phurmur](https://github.com/gaspware/phurmur) 0.15 or newer, in English and Norwegian.

- **By themselves:** after a number of posts, topics or days as a member. Nobody loses a badge again.
- **By hand:** moderators give them on the profile of a member, and can take those back.
- Everyone can see all badges and who has them at `/x/badges/`, and the block **Newest badges** shows who got one lately.

Turn it on, then open **Admin → Badges**. A button there makes five to begin with. Who gives badges is a permission under **Admin → Groups**.

## Installing

Install the zip from a release under **Admin → Extensions**, and turn it on. To make the zip yourself, run `npm run pack`.

## Working on it

There is nothing to build and there are no packages to install. The tests run in a real Phurmur, so put a copy of its repository beside this one, run `npm ci` there, and start PostgreSQL as its README says. Then run `npm test` here. `PHURMUR_DIR` is for a copy somewhere else.

A new version needs its number in `phurmur.json` and a tag such as `v1.0.1`, which makes the release. Never change a file in `migrations/` that has been released.

Licence: [MPL 2.0](LICENSE).
