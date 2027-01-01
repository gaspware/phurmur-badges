const COLOURS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink']
const isId = (text) => /^[1-9]\d{0,17}$/.test(text ?? '')
/** One emoji, or up to two letters. */
const isIcon = (text) => text.length <= 30 && [...new Intl.Segmenter().segment(text)].length <= (/^[\p{L}\p{N}]+$/u.test(text) ? 2 : 1)

/** @param {import('../phurmur/src/extensions/api.ts').ExtensionApi} phurmur */
export default function (phurmur) {
  const { html, sql, t, tn } = phurmur

  phurmur.permission({ id: 'give', label: 'Give badges and take them back', defaults: ['moderators'] })
  phurmur.link({ place: 'admin', label: 'Badges', path: 'admin' })

  const beside = Math.max(0, Math.min(10, Math.floor(phurmur.setting('beside'))))
  const all = () => sql`SELECT b.*, (SELECT count(*)::int FROM awards a WHERE a.badge_id = b.id) AS members FROM badges b ORDER BY b.rule NULLS LAST, b.amount, b.id`
  const find = async (id) => (isId(id) ? ((await sql`SELECT * FROM badges WHERE id = ${id}`)[0] ?? null) : null)
  const profile = (username) => `/u/${encodeURIComponent(username)}`

  const ruleText = ({ rule, amount }) => ({
    topics: () => tn('For starting {n} topic', 'For starting {n} topics', amount),
    posts: () => tn('For writing {n} post', 'For writing {n} posts', amount),
    days: () => tn('For being a member for {n} day', 'For being a member for {n} days', amount),
  })[rule]?.() ?? t('Given by a moderator')
  const icon = (badge) => html`<span class="badges-icon colour-${badge.colour}" aria-hidden="true">${badge.icon}</span>`
  const pill = (badge) => html`<a class="badges-pill" href="${phurmur.url(badge.id)}" title="${badge.description || ruleText(badge)}">${icon(badge)} ${badge.name}</a>`

  // Giving

  const tell = (userId, badge) => phurmur.notify(userId, () => ({ text: t('You got the badge “{name}”', { name: badge.name }), path: phurmur.url(badge.id) }))

  /** Gives the badges that members have earned, to one member or to all. Nobody loses one again. */
  const award = async ({ memberId = null, quiet = false } = {}) => {
    const given = await sql`
      INSERT INTO awards (badge_id, user_id)
      SELECT b.id, m.id FROM badges b CROSS JOIN LATERAL (
        SELECT u.id FROM public.users u
        WHERE u.email_confirmed_at IS NOT NULL AND (${memberId}::bigint IS NULL OR u.id = ${memberId}) AND b.amount <= CASE b.rule
          WHEN 'days' THEN extract(day FROM now() - u.created_at)
          WHEN 'topics' THEN (SELECT count(*) FROM public.topics t WHERE t.author_id = u.id AND t.state = 'shown')
          WHEN 'posts' THEN (SELECT count(*) FROM public.posts p JOIN public.topics t ON t.id = p.topic_id WHERE p.author_id = u.id AND p.state = 'shown' AND t.state = 'shown')
        END AND NOT EXISTS (SELECT 1 FROM awards a WHERE a.badge_id = b.id AND a.user_id = u.id)
      ) m WHERE b.rule IS NOT NULL
      ON CONFLICT DO NOTHING RETURNING badge_id, user_id`
    if (quiet || !given.length) return
    const badges = new Map((await all()).map((b) => [b.id, b]))
    for (const a of given) await tell(a.user_id, badges.get(a.badge_id))
  }
  const wrote = ({ post }) => post.authorId && award({ memberId: post.authorId })
  phurmur.on('topic.created', wrote)
  phurmur.on('reply.created', wrote)
  phurmur.jobs.every(60, 'award', () => award())

  // Where they show

  if (beside > 0) {
    phurmur.slot('post.author', {
      prepare: async (posts) => {
        const authors = [...new Set(posts.map((p) => p.authorId).filter(Boolean))]
        const rows = await sql`SELECT a.user_id, b.* FROM awards a JOIN badges b ON b.id = a.badge_id
          WHERE a.user_id = ANY (${authors}::bigint[]) ORDER BY a.by_hand DESC, b.amount DESC, a.awarded_at DESC`
        return Map.groupBy(rows, (r) => r.user_id)
      },
      render: (post, context, byAuthor) => {
        const mine = byAuthor.get(post.authorId)
        return mine && html`<span class="badges-row">${mine.slice(0, beside).map((b) => html`<a href="${phurmur.url(b.id)}" title="${b.name}">${icon(b)}<span class="unseen">${b.name}</span></a>`)}</span>`
      },
    })
  }

  phurmur.slot('profile', {
    render: async (member, { can }) => {
      const mine = await sql`SELECT b.*, a.by_hand FROM awards a JOIN badges b ON b.id = a.badge_id WHERE a.user_id = ${member.id} ORDER BY a.awarded_at DESC`
      const may = can('give')
      const others = may ? (await all()).filter((b) => !mine.some((m) => m.id === b.id)) : []
      if (!mine.length && !others.length) return null
      return html`<section class="badges-mine">
        <h2>${t('Badges')}</h2>
        ${mine.length ? html`<ul class="badges-list">${mine.map((b) => html`<li>${pill(b)}${may && b.by_hand && html`
          <form method="post" action="${phurmur.url(`${b.id}/take`)}"><input type="hidden" name="username" value="${member.username}"><button class="link">${t('Take back')}<span class="unseen"> ${b.name}</span></button></form>`}</li>`)}</ul>` : html`<p>${t('None yet.')}</p>`}
        ${others.length > 0 && html`<form class="row" method="post" action="${phurmur.url('give')}">
          <input type="hidden" name="username" value="${member.username}">
          <label class="unseen" for="badges-give">${t('Badge')}</label>
          <select id="badges-give" name="badge">${others.map((b) => html`<option value="${b.id}">${b.icon} ${b.name}</option>`)}</select>
          <button class="button quiet">${t('Give this badge')}</button>
        </form>`}
      </section>`
    },
  })

  phurmur.block({
    slug: 'newest',
    name: 'Newest badges',
    description: 'Who got a badge lately',
    schema: { fields: [
      { name: 'title', label: 'Title', type: 'text', default: 'Newest badges' },
      { name: 'limit', label: 'How many', type: 'number', default: 5, min: 1, max: 30 },
    ] },
    render: async ({ title, limit }) => {
      const rows = await sql`SELECT b.*, u.username FROM awards a JOIN badges b ON b.id = a.badge_id JOIN public.users u ON u.id = a.user_id ORDER BY a.awarded_at DESC, b.id LIMIT ${limit}`
      return rows.length > 0 && html`<section class="panel">${title && html`<h2>${title}</h2>`}
        <ul class="lines">${rows.map((r) => html`<li class="row">${pill(r)} <a class="author" href="${profile(r.username)}">${r.username}</a></li>`)}</ul></section>`
    },
  })

  phurmur.memberData({
    export: (member) => sql`SELECT b.name, a.by_hand AS "givenByHand", a.awarded_at AS "awardedAt" FROM awards a JOIN badges b ON b.id = a.badge_id WHERE a.user_id = ${member.id} ORDER BY a.awarded_at`,
  })

  // Pages for everyone

  phurmur.route('GET', '', async () => {
    const badges = await all()
    return {
      title: t('Badges'),
      body: badges.length ? html`<ul class="list">${badges.map((b) => html`<li>${icon(b)}<div><h2><a href="${phurmur.url(b.id)}">${b.name}</a></h2><p>${b.description || ruleText(b)}</p></div><span class="meta">${tn('{n} member', '{n} members', b.members)}</span></li>`)}</ul>`
        : html`<p>${t('There are no badges yet.')}</p>`,
    }
  })
  // By hand

  phurmur.route('POST', 'give', async ({ form, can }) => {
    if (!can('give')) return null
    const [badge, member] = [await find(form.badge), await phurmur.members.find(form.username ?? '')]
    if (!badge || !member) return null
    const [given] = await sql`INSERT INTO awards (badge_id, user_id, by_hand) VALUES (${badge.id}, ${member.id}, true) ON CONFLICT DO NOTHING RETURNING 1`
    if (given) await tell(member.id, badge)
    return { redirect: profile(member.username) }
  })
  phurmur.route('POST', ':badge/take', async ({ params, form, can }) => {
    if (!can('give')) return null
    const [badge, member] = [await find(params.badge), await phurmur.members.find(form.username ?? '')]
    if (!badge || !member) return null
    await sql`DELETE FROM awards WHERE badge_id = ${badge.id} AND user_id = ${member.id} AND by_hand`
    return { redirect: profile(member.username) }
  })

  // For admins

  const fields = (v) => html`
    <label for="name">${t('Name')}</label><input id="name" name="name" maxlength="40" required value="${v.name}">
    <label for="icon">${t('Icon')}</label><input id="icon" name="icon" maxlength="30" required value="${v.icon}" placeholder="🏅">
    <p class="meta">${t('One emoji, or up to two letters.')}</p>
    <label for="colour">${t('Colour')}</label>
    <select id="colour" name="colour">${[t('Red'), t('Orange'), t('Yellow'), t('Green'), t('Teal'), t('Blue'), t('Purple'), t('Pink')].map((name, i) => html`<option value="${COLOURS[i]}"${v.colour === COLOURS[i] && html` selected`}>${name}</option>`)}</select>
    <label for="description">${t('What it is for')}</label><input id="description" name="description" maxlength="200" value="${v.description}">
    <p class="meta">${t('Leave it empty to show the rule below.')}</p>
    <label for="rule">${t('Who gets it')}</label>
    <select id="rule" name="rule">${[['', t('Those a moderator gives it to')], ['posts', t('Everyone who has written this many posts')], ['topics', t('Everyone who has started this many topics')], ['days', t('Everyone who has been a member for this many days')]].map(([value, label]) => html`<option value="${value}"${(v.rule ?? '') === value && html` selected`}>${label}</option>`)}</select>
    <label for="amount">${t('How many')}</label><input id="amount" name="amount" type="number" min="1" max="1000000" value="${v.amount || 10}">
    <p class="meta">${t('Nobody loses a badge again, also when you change this.')}</p>`
  const read = (form) => {
    const v = { name: (form.name ?? '').trim(), icon: (form.icon ?? '').trim(), colour: form.colour, description: (form.description ?? '').trim(), rule: form.rule || null, amount: Number(form.amount) }
    const problem = !v.name || v.name.length > 40 ? t('Write a name of at most 40 characters.')
      : !v.icon || !isIcon(v.icon) ? t('The icon must be one emoji, or up to two letters.')
        : !COLOURS.includes(v.colour) || ![null, 'posts', 'topics', 'days'].includes(v.rule) || v.description.length > 200 ? t('Something in the form isn’t right.')
          : v.rule && !(Number.isInteger(v.amount) && v.amount >= 1 && v.amount <= 1e6) ? t('Write a whole number from 1.') : null
    return { v: { ...v, amount: v.rule ? v.amount : 0 }, problem }
  }
  const problemText = (problem) => problem && html`<p class="problem" role="alert">${problem}</p>`

  const adminPage = async (v = { name: '', icon: '', colour: 'yellow', description: '', rule: null, amount: 10 }, problem) => {
    const badges = await all()
    return {
      menu: 'admin', title: t('Badges'), status: problem ? 400 : 200,
      body: html`${problemText(problem)}
        ${badges.length ? html`<ul class="list">${badges.map((b) => html`<li>${icon(b)}<div><h2><a href="${phurmur.url(`admin/${b.id}`)}">${b.name}</a></h2><p>${ruleText(b)}</p></div><span class="meta">${tn('{n} member', '{n} members', b.members)}</span></li>`)}</ul>`
          : html`<p>${t('There are no badges yet.')}</p><form method="post" action="${phurmur.url('admin/start')}"><button class="button">${t('Make a few to begin with')}</button></form>`}
        <p>${t('Moderators give badges on the profile of a member.')}</p>
        <h2>${t('New badge')}</h2>
        <form class="stack" method="post" action="${phurmur.url('admin')}">${fields(v)}<button>${t('Add')}</button></form>`,
    }
  }
  const editPage = (badge, v = badge, problem) => ({
    menu: 'admin', title: badge.name, status: problem ? 400 : 200,
    body: html`${problemText(problem)}
      <p><a href="${phurmur.url('admin')}">${t('All badges')}</a></p>
      <form class="stack" method="post" action="${phurmur.url(`admin/${badge.id}`)}">${fields(v)}<button>${t('Save')}</button></form>
      <h2>${t('Delete')}</h2>
      <form class="stack" method="post" action="${phurmur.url(`admin/${badge.id}/delete`)}"><label class="check"><input type="checkbox" name="sure" value="yes" required> ${t('Everyone who has it loses it')}</label><button class="quiet">${t('Delete this badge')}</button></form>`,
  })
  const back = { redirect: phurmur.url('admin') }

  phurmur.route('GET', 'admin', ({ admin }) => (admin ? adminPage() : null))
  phurmur.route('POST', 'admin', async ({ admin, form }) => {
    if (!admin) return null
    const { v, problem } = read(form)
    if (problem) return adminPage(v, problem)
    await sql`INSERT INTO badges ${sql(v)}`
    // Those who have earned it already get it without a flood of notifications.
    await award({ quiet: true })
    return back
  })
  phurmur.route('POST', 'admin/start', async ({ admin }) => {
    if (!admin) return null
    if (!(await all()).length) {
      await sql`INSERT INTO badges ${sql([
        { name: t('First words'), icon: '👋', colour: 'green', rule: 'posts', amount: 1 },
        { name: t('Talkative'), icon: '💬', colour: 'blue', rule: 'posts', amount: 100 },
        { name: t('Conversation starter'), icon: '💡', colour: 'yellow', rule: 'topics', amount: 10 },
        { name: t('One year here'), icon: '🎂', colour: 'pink', rule: 'days', amount: 365 },
        { name: t('Good helper'), icon: '🤝', colour: 'purple', rule: null, amount: 0 },
      ])}`
      await award({ quiet: true })
    }
    return back
  })
  phurmur.route('GET', 'admin/:badge', async ({ admin, params }) => {
    const badge = admin && (await find(params.badge))
    return badge ? editPage(badge) : null
  })
  phurmur.route('POST', 'admin/:badge', async ({ admin, params, form }) => {
    const badge = admin && (await find(params.badge))
    if (!badge) return null
    const { v, problem } = read(form)
    if (problem) return editPage(badge, v, problem)
    await sql`UPDATE badges SET ${sql(v)} WHERE id = ${badge.id}`
    await award({ quiet: true })
    return back
  })
  phurmur.route('POST', 'admin/:badge/delete', async ({ admin, params, form }) => {
    const badge = admin && (await find(params.badge))
    if (!badge) return null
    if (form.sure !== 'yes') return editPage(badge, badge, t('Tick the box to confirm.'))
    await sql`DELETE FROM badges WHERE id = ${badge.id}`
    return back
  })

  // Last, because it also fits the other addresses.
  phurmur.route('GET', ':badge', async ({ params }) => {
    const badge = await find(params.badge)
    if (!badge) return null
    const who = await sql`SELECT u.username, '/uploads/' || u.avatar AS avatar, a.awarded_at FROM awards a JOIN public.users u ON u.id = a.user_id WHERE a.badge_id = ${badge.id} ORDER BY a.awarded_at DESC, u.id LIMIT 200`
    return {
      title: badge.name,
      body: html`<p class="row">${icon(badge)} <span>${badge.description && html`${badge.description} · `}${ruleText(badge)}</span></p>
        ${who.length ? html`<ul class="list">${who.map((m) => html`<li><div>${phurmur.person(m)}</div><span class="meta">${phurmur.date(m.awarded_at)}</span></li>`)}</ul>` : html`<p>${t('Nobody has it yet.')}</p>`}
        <p><a href="${phurmur.url('')}">${t('All badges')}</a></p>`,
    }
  })
}
