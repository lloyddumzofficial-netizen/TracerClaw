import { expect, test } from '@playwright/test';
import { loadEnvConfig } from '@next/env';
import { readFile } from 'node:fs/promises';

loadEnvConfig(process.cwd());

async function openProjectLibrary(page) {
  await page.getByRole('button', { name: /Workspace menu for/ }).click();
  await page.getByRole('button', { name: 'View all projects', exact: true }).click();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 760 });
  const user = { id: 'projects-scroll-user', email: 'scroll@example.test', app_metadata: {}, user_metadata: {} };
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const reference = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split('.')[0];
  const session = { access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: user.id, exp: Math.floor(Date.now()/1000)+3600 })}.test`, refresh_token: 'test', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now()/1000)+3600, user };
  await page.addInitScript(({ key, value, id }) => {
    localStorage.setItem('cookie_consent', 'declined');
    localStorage.setItem('ai_disclaimer_seen', '1');
    localStorage.setItem('onboarding_seen', '1');
    document.cookie = `${key}=base64-${value}; path=/; SameSite=Lax`;
  }, { key: `sb-${reference}-auth-token`, value: encode(session) });
  const newest = Date.now();
  const projects = Array.from({ length: 18 }, (_, i) => ({ id: `project-${i}`, name: `Artwork ${i}`, trace_type: 'mockup', created_at: new Date(newest - i * 1000).toISOString(), original_image_url: null }));
  await page.route('**/auth/v1/**', route => route.fulfill({ json: user }));
  await page.route('**/rest/v1/**', route => route.fulfill({ json: route.request().url().includes('/projects') ? projects : { credits: 10 } }));
  await page.route('**/api/public-stats', route => route.fulfill({ json: { success: true, totalUsers: 8000, reviewCount: 0, avatars: [] } }));
  await page.route('**/api/welcome-trial', route => route.fulfill({ json: { enabled: false } }));
  await page.route('**/api/referrals/status', route => route.fulfill({ json: { enabled: false } }));
  await page.route('**/api/referral-rewards', route => route.fulfill({ json: { notifications: [], balance: 10 } }));
  await page.route('**/api/integrations/status', route => route.fulfill({ json: { configured: { googleDrive: true }, googleDrive: { connected: false } } }));
  await page.route('**/api/design-extract?scope=access', route => route.fulfill({ json: { enabled: false } }));
  await page.goto('/');
  await expect(page.locator('[data-home-smooth]')).toBeAttached();
  await expect(page.locator('.recent-card')).toHaveCount(18);
  await page.evaluate(() => document.fonts.ready);
  // Take card measurements after the entrance, without waiting on thumbnail animations.
  await page.locator('[data-project-scroll]').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
});

test('Google sign-in return shows the opening screen instead of the homepage before hydration', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem('desaynclaw:member-home');
    sessionStorage.setItem('desaynclaw:google-home-pending', String(Date.now() + 60_000));
  });
  let releaseScripts;
  const scripts = new Promise(resolve => { releaseScripts = resolve; });
  await page.route('**/_next/static/chunks/*.js', async route => {
    await scripts;
    await route.fallback();
  });
  const loader = page.getByText('Opening your workspace', { exact: true });
  try {
    await page.reload({ waitUntil: 'commit' });
    await expect(loader).toBeVisible();
    await expect(loader.locator('..').locator('svg path')).toHaveCSS('fill', 'rgb(255, 215, 0)');
    await expect(page.locator('.has-guest-home')).toBeHidden();
  } finally {
    releaseScripts();
  }
  await expect(page.getByRole('region', { name: 'Project dashboard' })).toBeVisible();
  await expect(loader).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('desaynclaw:google-home-pending'))).toBeNull();
});

test('PSD update fits beside the dashboard title or below it on narrow screens', async ({ page }) => {
  const update = page.getByLabel('PSD export announcement');
  const header = update.locator('..');
  for (const width of [1920, 1366, 1025, 1024, 768, 375]) {
    await page.setViewportSize({ width, height: 768 });
    if (width <= 660) await header.scrollIntoViewIfNeeded();
    await expect(update).toBeVisible();
    const banner = await update.boundingBox();
    expect(banner.x).toBeGreaterThanOrEqual(0);
    expect(banner.x + banner.width).toBeLessThanOrEqual(width);
    if (width > 1024) {
      const title = await header.getByRole('heading').boundingBox();
      const bell = await header.getByRole('button', { name: /^Notifications/ }).boundingBox();
      const balance = await header.getByRole('button', { name: /Claws available/ }).boundingBox();
      expect(title.x + title.width).toBeLessThanOrEqual(banner.x);
      expect(banner.x + banner.width).toBeLessThanOrEqual(bell.x);
      expect(bell.x + bell.width).toBeLessThanOrEqual(balance.x);
      expect(banner.y).toBeLessThan(title.y + title.height);
    } else {
      const privacy = await header.getByRole('link', { name: 'Privacy policy' }).boundingBox();
      expect(banner.y).toBeGreaterThanOrEqual(privacy.y + privacy.height);
    }
  }
  await update.getByRole('button', { name: 'Dismiss announcement' }).click();
  await expect(update).toHaveCount(0);
});

test('notifications show active projects only, remember reads and clear at the 24-hour cutoff', async ({ page }) => {
  const start = Date.now();
  await page.clock.install({ time: start });
  const day = 86_400_000;
  const timestamp = offset => new Date(start + offset).toISOString();
  const projects = [
    { id: 'soon', name: 'Tournament jersey', created_at: timestamp(-3 * day + 90_000) },
    { id: 'upload', name: 'Team logo', created_at: timestamp(-day + 60_000) },
    { id: 'old', name: 'Older artwork', created_at: timestamp(-day), expires_at: timestamp(day + 120_000) },
    { id: 'trash', name: 'Discarded', created_at: timestamp(-1000) },
  ].map(project => ({ ...project, trace_type: 'mockup', original_image_url: '/new-logo/wordmark-logo.png' }));
  await page.evaluate(() => localStorage.setItem('desaynclaw:project-trash:projects-scroll-user', '["trash"]'));
  await page.route('**/rest/v1/projects?**', route => route.fulfill({ json: projects }));
  await page.route('**/api/proxy?*', route => route.fulfill({ path: 'public/new-logo/wordmark-logo.png', contentType: 'image/png' }));
  await page.reload();
  const bell = page.getByRole('button', { name: /^Notifications/ });
  const panel = page.getByRole('region', { name: 'Notifications' });
  await expect(bell).toHaveAccessibleName('Notifications, 2 unread');
  await expect(bell.getByText('2', { exact: true })).toBeVisible();
  await bell.click();
  await expect(panel).toContainText('1 project expires within 24 hours');
  await expect(panel).toContainText('1 new upload');
  await expect(panel).toContainText('Team logo');
  await expect(bell).toHaveAccessibleName('Notifications');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await page.reload();
  await expect(page.locator('.recent-card')).toHaveCount(3);
  await expect(bell).toHaveAccessibleName('Notifications');
  const search = page.getByRole('searchbox', { name: 'Search recent projects' });
  await search.fill('Team logo');
  await bell.click();
  await panel.getByRole('button', { name: /Tournament jersey/ }).click();
  await expect(panel).toBeHidden();
  const review = page.getByRole('dialog', { name: 'Expiring projects' });
  await expect(review.getByRole('listitem')).toHaveCount(1);
  await expect(review).toContainText('Tournament jersey');
  await expect(review.locator('li img')).toHaveAttribute('data-preview-loaded', 'true');
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('Team logo');
  await page.setViewportSize({ width: 320, height: 640 });
  await bell.scrollIntoViewIfNeeded();
  await bell.click();
  await expect(panel).toBeInViewport({ ratio: 1 });
  await page.clock.fastForward(61_000);
  await expect(panel).not.toContainText('Team logo');
  await expect(panel).toContainText('Tournament jersey');
  await page.clock.fastForward(30_000);
  await expect(panel).toContainText('No new notifications');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('desaynclaw:notifications-seen:projects-scroll-user'))).toBeNull();
  await panel.getByRole('button', { name: 'Close notifications' }).click();
  await page.clock.fastForward(30_000);
  await expect(bell).toHaveAccessibleName('Notifications, 1 unread');
  await expect(bell.getByText('1', { exact: true })).toBeVisible();
  await bell.click();
  await expect(panel).toContainText('Older artwork');
});

test('project thumbnails stay clean during refresh and recover failed image requests', async ({ page }) => {
  const publicSource = `${process.env.CLOUDFLARE_PUBLIC_URL.replace(/\/$/, '')}/qa/dashboard-preview.png`;
  const expiredSource = 'https://thumbnail.test/expired.png';
  const renewedSource = 'https://thumbnail.test/renewed.png';
  const projects = [
    { id: 'public-preview', name: 'Public preview', original_image_url: publicSource },
    { id: 'missing-preview', name: 'Missing preview', original_image_url: 'https://thumbnail.test/missing.png' },
  ].map(project => ({ ...project, trace_type: 'mockup', created_at: new Date().toISOString() }));
  const design = {
    id: 'signed-preview', name: 'Private preview', original_image_url: expiredSource,
    trace_type: 'design_extract', created_at: new Date().toISOString(),
  };
  const image = { status: 200, contentType: 'image/png', path: 'public/new-logo/wordmark-logo.png' };
  let releasePublicImage;
  const publicImage = new Promise(resolve => { releasePublicImage = resolve; });
  let publicProxyCalls = 0;
  let renewals = 0;
  let directImageAvailable = false;

  await page.route('**/rest/v1/projects?**', route => route.fulfill({ json: projects }));
  await page.route('**/api/design-extract?**', route => {
    const url = new URL(route.request().url());
    return route.fulfill({ json: url.searchParams.has('scope') ? { enabled: true } : { projects: [design] } });
  });
  await page.route('**/api/design-extract/signed-preview?scope=thumbnail', route => {
    expect(route.request().headers().authorization).toMatch(/^Bearer /);
    renewals++;
    return route.fulfill({ json: { thumbnailUrl: renewedSource } });
  });
  await page.route(publicSource, async route => {
    await publicImage;
    return directImageAvailable ? route.fulfill(image) : route.fulfill({ status: 429 });
  });
  await page.route('**/api/proxy?url=**', route => {
    const url = new URL(route.request().url()).searchParams.get('url');
    if (url !== publicSource) return route.fulfill({ status: 404 });
    publicProxyCalls++;
    return route.fulfill(image);
  });
  await page.route(expiredSource, route => route.fulfill({ status: 403 }));
  await page.route(renewedSource, route => route.fulfill(image));

  try {
    await page.reload();
    const preview = name => page.locator('.recent-card').filter({ hasText: name }).locator('.recent-thumb');
    const publicPreview = preview('Public preview').locator('img');
    await expect(publicPreview).toHaveAttribute('src', publicSource);
    await expect(publicPreview).toHaveCSS('opacity', '0');
    expect(publicProxyCalls).toBe(0);

    releasePublicImage();
    await expect(publicPreview).toHaveCSS('opacity', '1');
    expect(publicProxyCalls).toBe(1);
    await expect(preview('Private preview').locator('img')).toHaveAttribute('src', renewedSource);
    await expect(preview('Private preview').locator('img')).toHaveCSS('opacity', '1');
    expect(renewals).toBe(1);
    await expect(preview('Missing preview').getByText('Preview unavailable')).toBeVisible();
    await expect(preview('Missing preview').locator('img')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Missing preview/ })).toBeEnabled();

    directImageAvailable = true;
    await page.reload();
    await expect(publicPreview).toHaveCSS('opacity', '1');
    await expect(publicPreview).toHaveAttribute('src', publicSource);
    expect(publicProxyCalls).toBe(1);
  } finally {
    releasePublicImage();
  }
});

test('dashboard upload retries after a cooldown and reuses the uploaded file and request ID', async ({ page }) => {
  let signRequests = 0;
  let storageWrites = 0;
  const creations = [];
  await page.route('**/api/upload-url', route => {
    signRequests++;
    return signRequests === 1
      ? route.fulfill({ status: 429, headers: { 'Retry-After': '2' }, json: {} })
      : route.fulfill({ json: { uploadUrl: 'https://upload.test/put', publicUrl: 'https://upload.test/art.png' } });
  });
  await page.route('https://upload.test/put', route => {
    storageWrites++;
    return route.fulfill({ status: 200 });
  });
  await page.route('**/api/upload', route => {
    creations.push(route.request().postDataJSON());
    return creations.length === 1
      ? route.abort('connectionreset')
      : route.fulfill({ json: { projectId: 'project-0' } });
  });

  await page.locator('input[type=file][accept="image/*"]').setInputFiles('public/favicon-feature.png');
  const picker = page.getByRole('dialog').filter({ hasText: 'Logo Vectorizer' });
  await picker.getByText('Logo Vectorizer', { exact: true }).click();
  const projectName = picker.getByRole('textbox', { name: 'Project Name' });
  await expect(projectName).toHaveValue('Favicon Feature');
  await projectName.fill('Club Emblem');
  await picker.getByRole('button', { name: /Select Image & Create/ }).click();
  await expect(page.getByRole('button', { name: /Try again in/ })).toBeDisabled();
  expect(signRequests).toBe(1);
  await page.getByRole('button', { name: 'Retry upload' }).click();
  await expect(page.getByText('Your image is already uploaded.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Retry upload' }).click();
  await expect(page).toHaveURL(/\/workspace\/project-0$/);
  expect(signRequests).toBe(2);
  expect(storageWrites).toBe(1);
  expect(creations).toHaveLength(2);
  expect(creations[0].requestId).toBeTruthy();
  expect(creations[0].projectName).toBe('Club Emblem');
  expect(creations[1]).toEqual(creations[0]);
});

test('dashboard renders available projects and retries only the source that failed', async ({ page }) => {
  const garment = { id: 'available-artwork', name: 'Available artwork', trace_type: 'mockup', created_at: new Date().toISOString() };
  const design = { ...garment, id: 'recovered-design', name: 'Recovered design', trace_type: 'design_extract' };
  let releaseDesign;
  const delay = new Promise(resolve => { releaseDesign = resolve; });
  let garmentRequests = 0;
  let designRequests = 0;
  await page.route('**/rest/v1/projects?**', route => {
    garmentRequests++;
    return route.fulfill({ json: [garment] });
  });
  await page.route('**/api/design-extract?scope=access', route => route.fulfill({ json: { enabled: true } }));
  await page.route('**/api/design-extract?offset=0', async route => {
    if (++designRequests === 1) {
      await delay;
      return route.fulfill({ status: 500, json: { error: 'Service unavailable' } });
    }
    return route.fulfill({ json: { projects: [design] } });
  });

  try {
    await page.reload();
    await expect(page.getByRole('button', { name: /Available artwork/ })).toBeVisible();
    await expect.poll(() => designRequests).toBe(1);
    await expect(page.getByRole('button', { name: 'Retry projects' })).toHaveCount(0);
  } finally {
    releaseDesign();
  }
  await expect(page.getByText('Some projects couldn’t be refreshed.')).toBeVisible();
  const search = page.getByRole('searchbox', { name: 'Search recent projects' });
  await search.fill('Unmatched name');
  await expect(page.getByText('No matches in loaded projects.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(search).toBeFocused();
  await page.getByRole('button', { name: 'Retry projects' }).click();
  await expect(page.getByRole('button', { name: /Recovered design/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Available artwork/ })).toBeVisible();
  expect(garmentRequests).toBe(1);
  expect(designRequests).toBe(2);
});

test('dashboard distinguishes a failed project list from an empty one', async ({ page }) => {
  let recover = false;
  await page.route('**/rest/v1/projects?**', route => route.fulfill(recover ? { json: [] } : { status: 500, json: { message: 'Failed' } }));
  await page.route('**/api/design-extract?scope=access', route => route.fulfill({ status: 500, json: { error: 'Failed' } }));
  await page.reload();
  await expect(page.getByText('Couldn’t load your projects.')).toBeVisible();
  const empty = page.getByRole('heading', { name: 'No projects detected' });
  await expect(empty).toHaveCount(0);
  recover = true;
  await page.route('**/api/design-extract?scope=access', route => route.fulfill({ json: { enabled: false } }));
  await page.getByRole('button', { name: 'Retry projects' }).click();
  await expect(empty).toBeVisible();
  await page.getByRole('button', { name: 'Favorites', exact: true }).click();
  await expect(empty).toHaveCount(0);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Choose a workspace' })).toBeVisible();
});

test('All projects shows the branded empty state when every project is in Trash', async ({ page }) => {
  await page.evaluate(() => {
    const ids = Array.from({ length: 18 }, (_, index) => `project-${index}`);
    localStorage.setItem('desaynclaw:project-trash:projects-scroll-user', JSON.stringify(ids));
  });
  await page.reload();
  const empty = page.getByRole('heading', { name: 'No projects detected' });
  await expect(empty).toBeVisible();
  await page.getByRole('navigation', { name: 'Trash navigation' }).getByRole('button', { name: 'Trash' }).click();
  await expect(empty).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Trash' }).locator('.recent-card')).toHaveCount(18);
});

test('Design Extract keeps a large selected file through cooldown and project creation retry', async ({ page }) => {
  let signRequests = 0;
  let uploads = 0;
  const creations = [];
  const source = 'r2-private://design-extract/staging/projects-scroll-user/artwork.png';
  const project = { id: 'saved-design', revision: 0, source_url: 'https://upload.test/design.png', manifest: { layers: [], width: 40, height: 60 } };
  const image = await readFile('public/favicon-feature.png');
  const largeArtwork = Buffer.concat([image, Buffer.alloc(11 * 1024 * 1024)]);
  await page.route('**/api/design-extract?scope=access', route => route.fulfill({ json: { enabled: true } }));
  await page.route('**/api/design-extract?offset=0', route => route.fulfill({ json: { projects: [] } }));
  await page.route('**/api/upload-url', route => {
    expect(route.request().postDataJSON()).toMatchObject({ purpose: 'design_extract', fileSize: largeArtwork.length });
    return ++signRequests === 1
      ? route.fulfill({ status: 429, headers: { 'Retry-After': '2' }, json: {} })
      : route.fulfill({ json: { uploadUrl: 'https://upload.test/design-put', publicUrl: source } });
  });
  await page.route('https://upload.test/design-put', route => {
    uploads++;
    return route.fulfill({ status: 200 });
  });
  await page.route('**/api/design-extract', route => {
    creations.push(route.request().postDataJSON());
    return creations.length === 1 ? route.abort('connectionreset') : route.fulfill({ json: { project } });
  });
  await page.route('**/api/design-extract/saved-design', route => route.fulfill({ json: { project, job: null } }));
  await page.route('https://upload.test/design.png', route => route.fulfill({ contentType: 'image/png', path: 'public/favicon-feature.png' }));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Design Extract', exact: true }).first()).toBeVisible();
  await page.locator('input[type=file][accept="image/*"]').setInputFiles({ name: 'large-artwork.png', mimeType: 'image/png', buffer: largeArtwork });
  await page.getByRole('dialog', { name: 'Choose a workspace' }).getByRole('button', { name: 'Design Extract', exact: true }).click();
  await expect(page.getByRole('button', { name: /Try again in/ })).toBeDisabled();
  await page.getByRole('button', { name: 'Retry upload' }).click();
  await expect(page.getByText('Your image is already uploaded.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Retry upload' }).click();
  await expect(page).toHaveURL(/\/design-extract\/saved-design$/);
  expect(signRequests).toBe(2);
  expect(uploads).toBe(1);
  expect(creations).toHaveLength(2);
  expect(creations[0]).toEqual({ imageUrl: source, requestId: expect.any(String), projectName: 'Large Artwork' });
  expect(creations[1]).toEqual(creations[0]);
});

test('project stays visible through a failed permanent delete and is removed on confirmation', async ({ page }) => {
  let releaseDelete;
  const delay = new Promise(resolve => { releaseDelete = resolve; });
  let attempts = 0;
  await page.route('**/api/project?id=project-0', async route => {
    if (++attempts === 1) {
      await delay;
      return route.fulfill({ status: 500, json: { error: 'Couldn’t confirm deletion. Try again.' } });
    }
    return route.fulfill({ json: { success: true } });
  });
  const card = page.locator('.recent-card').filter({ hasText: 'Artwork 0' });
  await card.getByRole('button', { name: 'Project actions' }).click();
  await card.getByRole('button', { name: 'Delete', exact: true }).click();
  try {
    await page.getByRole('button', { name: 'Delete Forever' }).click();
    await expect(page.getByRole('button', { name: 'Deleting…' })).toBeDisabled();
    await expect(card).toBeAttached();
  } finally {
    releaseDelete();
  }
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t confirm deletion.' })).toBeVisible();
  await expect(card).toBeAttached();
  await page.getByRole('button', { name: 'Retry delete' }).click();
  await expect(card).toHaveCount(0);
  expect(attempts).toBe(2);
});

test('the workspace can recover a temporary lookup failure without leaving the project', async ({ page }) => {
  let attempts = 0;
  await page.route('**/rest/v1/projects?**', route => {
    if (!new URL(route.request().url()).searchParams.has('id')) return route.fallback();
    return ++attempts === 1 ? route.fulfill({ status: 500, json: { message: 'Failed' } })
      : route.fulfill({ json: { id: 'project-0', name: 'Artwork 0', trace_type: 'mockup', created_at: new Date().toISOString(), original_image_url: null } });
  });
  await page.getByRole('button', { name: /Artwork 0/ }).click();
  await expect(page).toHaveURL(/\/workspace\/project-0$/);
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t open this project.' })).toBeVisible();
  await page.getByRole('button', { name: 'Retry opening project' }).click();
  await expect(page.getByRole('button', { name: 'Retry opening project' })).toHaveCount(0);
  await expect(page.getByText('Loading Document...')).toHaveCount(0);
  await expect(page).toHaveURL(/\/workspace\/project-0$/);
  expect(attempts).toBe(2);
});

test('a narrow desktop window can open the workspace chooser', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 760 });
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Choose a workspace' })).toBeVisible();
});

test('feature spotlight respects reduced motion and lets users browse without video', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'connection', { value: { saveData: true } });
  });
  await page.clock.install();
  await page.reload();
  const spotlight = page.getByRole('region', { name: 'Feature spotlight' });
  await expect(spotlight.getByText('Garment Extract')).toBeVisible();
  await expect(spotlight.locator('video')).toHaveCount(0);
  await page.clock.fastForward(4100);
  await expect(spotlight.getByText('Logo Vectorizer')).toBeVisible();
  await expect(spotlight.locator('[data-slide="in"]')).toHaveCSS('animation-name', 'none');
  await spotlight.getByRole('button', { name: 'Previous feature' }).click();
  await expect(spotlight.getByText('Garment Extract')).toBeVisible();
  await spotlight.getByRole('button', { name: 'Next feature' }).click();
  await spotlight.getByRole('button', { name: /Explore features/ }).click();
  const gallery = page.getByRole('dialog', { name: 'Explore features' });
  await expect(gallery.getByText('Design Extract')).toHaveCount(0);
  await gallery.getByRole('button', { name: /Logo Vectorizer/ }).click();
  await expect(gallery).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'New project details' })).toContainText('Logo Vectorizer');
});

test('feature gallery works while projects are loading and shows all accessible artwork', async ({ page }) => {
  let releaseProjects;
  const pending = new Promise(resolve => { releaseProjects = resolve; });
  await page.route(url => url.pathname === '/rest/v1/projects', async route => {
    await pending;
    await route.fulfill({ json: [] });
  });
  await page.route('**/api/design-extract?scope=access', route => route.fulfill({ json: { enabled: true } }));
  try {
    await page.reload();
    await expect(page.getByText('Loading projects…')).toBeVisible();
    const open = page.getByRole('button', { name: /Explore features/ });
    await open.click();
    const gallery = page.getByRole('dialog', { name: 'Explore features' });
    await expect(gallery.locator('img')).toHaveCount(4);
    await gallery.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode())));
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
  } finally {
    releaseProjects();
  }
});

test('feature spotlight fits the sidebar and loops even under the pointer', async ({ page }) => {
  const sidebar = page.getByRole('complementary', { name: 'Dashboard navigation' });
  const spotlight = sidebar.getByRole('region', { name: 'Feature spotlight' });
  await page.clock.install();
  await page.reload();
  await expect(spotlight.getByText('Garment Extract')).toBeVisible();
  await page.clock.fastForward(4100);
  await expect(spotlight.getByText('Logo Vectorizer')).toBeVisible();
  await expect(spotlight.locator('[data-slide="in"]')).toHaveCSS('animation-duration', '0.48s');
  await spotlight.hover();
  await page.clock.fastForward(4100);
  await expect(spotlight.getByText('Pattern Rebuilder')).toBeVisible();
  await spotlight.getByRole('button', { name: 'Next feature' }).focus();
  await page.clock.fastForward(4100);
  await expect(spotlight.getByText('Garment Extract')).toBeVisible();
  for (const [width, height] of [[1920, 950], [1366, 850], [1280, 768], [1366, 680], [1024, 621], [768, 440]]) {
    await page.setViewportSize({ width, height });
    await expect(spotlight).toBeInViewport({ ratio: 1 });
    await expect(sidebar.getByRole('button', { name: 'Log out' })).toBeInViewport({ ratio: 1 });
    const box = await spotlight.boundingBox();
    expect(height - (box.y + box.height)).toBeLessThanOrEqual(12);
    expect(await spotlight.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
});

test('long filenames stay inside project cards and keep the full name on hover', async ({ page }) => {
  const names = ['Ad5d1ebe E061 4239 Bb06 A4c4 Long Artwork Filename', 'A'.repeat(95) + '.png'];
  const projects = names.map((name, index) => ({
    id: 'long-' + index, name, trace_type: 'upscale', created_at: new Date().toISOString(),
  }));
  await page.route('**/rest/v1/projects*', route => route.fulfill({ json: projects }));
  await page.reload();
  async function checkCards(root) {
    for (const [index, name] of names.entries()) {
      const title = root.locator(`[data-project-id="long-${index}"] .recent-name`);
      await expect(title).toHaveAttribute('title', name);
      await expect(title).toHaveCSS('text-overflow', 'ellipsis');
      expect(await title.evaluate(node => {
        const row = node.closest('.recent-info');
        return node.scrollWidth > node.clientWidth && row.scrollWidth <= row.clientWidth &&
          node.getBoundingClientRect().right <= row.getBoundingClientRect().right - 8;
      })).toBe(true);
    }
  }
  await checkCards(page);
  await openProjectLibrary(page);
  await checkCards(page.getByRole('dialog', { name: 'All Projects' }));
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'List view' }).click();
  await page.setViewportSize({ width: 390, height: 800 });
  await checkCards(page);
});

test('All Projects scrolls without moving the dashboard behind it', async ({ page }) => {
  const trigger = page.getByRole('button', { name: /Workspace menu for/ });
  await openProjectLibrary(page);
  const dialog = page.getByRole('dialog', { name: 'All Projects' });
  await expect(dialog.locator('.recent-card')).toHaveCount(18);
  await expect.poll(() => dialog.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
  const position = await page.evaluate(() => window.scrollY);
  await dialog.locator('.recent-card').first().hover();
  await page.mouse.wheel(0, 260);
  await expect.poll(() => dialog.evaluate(element => element.scrollTop)).toBeGreaterThan(20);
  expect(await page.evaluate(() => window.scrollY)).toBe(position);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('browser Back restores the project list scroll and focuses the opened card', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByRole('button', { name: 'List view' }).click();
  const card = page.getByRole('button', { name: /Artwork 15/ });
  const scroll = page.locator('[data-project-scroll]');
  const scrollTop = () => scroll.evaluate(element => element.scrollTop);
  const header = page.getByRole('heading', { name: 'Projects', exact: true });
  const filters = page.getByRole('group', { name: 'Library filters' });
  const headerBeforeScroll = await header.boundingBox();
  const filtersBeforeScroll = await filters.boundingBox();
  await scroll.locator('.recent-card').first().hover();
  await page.mouse.wheel(0, 260);
  await expect.poll(scrollTop).toBeGreaterThan(0);
  expect(await header.boundingBox()).toEqual(headerBeforeScroll);
  expect(await filters.boundingBox()).toEqual(filtersBeforeScroll);
  await card.scrollIntoViewIfNeeded();
  const before = await scrollTop();
  expect(before).toBeGreaterThan(0);
  await card.press('Enter');
  await expect(page).toHaveURL(/\/workspace\/project-15$/);
  await page.goBack();
  await expect(card).toBeFocused();
  await expect.poll(scrollTop).toBe(before);
  await expect(scroll).toHaveCSS('animation-name', /projectsEnter/);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(scroll).toHaveCSS('animation-name', 'none');
  await expect.poll(scrollTop).toBe(before);
});

test('browser Back reopens All Projects at the card opened from the dialog', async ({ page }) => {
  await page.getByRole('button', { name: 'List view' }).click();
  await openProjectLibrary(page);
  const dialog = page.getByRole('dialog', { name: 'All Projects' });
  const card = dialog.getByRole('button', { name: /Artwork 15/ });
  await card.scrollIntoViewIfNeeded();
  const scrollTop = () => dialog.evaluate(element => element.scrollTop);
  const before = await scrollTop();
  expect(before).toBeGreaterThan(0);
  await card.press('Enter');
  await expect(page).toHaveURL(/\/workspace\/project-15$/);
  await page.goBack();
  await expect(dialog).toBeVisible();
  await expect(card).toBeFocused();
  await expect.poll(scrollTop).toBe(before);
});

test('search finds projects across the grid and carries into All Projects', async ({ page }) => {
  await page.getByRole('button', { name: 'Focus project search' }).click();
  const search = page.getByRole('searchbox', { name: 'Search recent projects' });
  await expect(search).toBeFocused();
  await search.press('Tab');
  await page.keyboard.press('Control+k');
  await expect(search).toBeFocused();
  await search.fill('Artwork 17');
  await expect(page.locator('.recent-card')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /Artwork 17/ })).toBeVisible();
  await openProjectLibrary(page);
  const dialog = page.getByRole('dialog', { name: 'All Projects' });
  const dialogSearch = dialog.getByRole('searchbox', { name: 'Search all projects' });
  await expect(dialogSearch).toHaveValue('Artwork 17');
  await dialogSearch.clear();
  await expect(dialog.locator('.recent-card')).toHaveCount(18);
  await dialog.getByRole('button', { name: 'Close all projects' }).click();
  await expect(page.locator('.recent-card')).toHaveCount(18);
});

test('dashboard labels saved crop projects that have not started processing as drafts', async ({ page }) => {
  const base = { trace_type: 'mockup', original_image_url: 'https://example.test/crop.png', created_at: new Date().toISOString() };
  const projects = [
    { ...base, id: 'draft', name: 'Saved crop' },
    { ...base, id: 'processing', name: 'Processing crop', credit_deducted: true },
    { ...base, id: 'complete', name: 'Finished crop', generated_image_url: 'https://example.test/output.png' },
    { ...base, id: 'failed', name: 'Failed crop', refunded: true },
  ];
  await page.route('**/rest/v1/projects?**', route => route.fulfill({ json: projects }));
  await page.reload();
  await expect(page.locator('.recent-card').getByText('Draft', { exact: true })).toHaveCount(1);
  await expect(page.locator('.recent-card').filter({ hasText: 'Saved crop' }).getByText('Draft', { exact: true })).toBeVisible();
});

test('dashboard project cards wrap and can be scrolled to on desktop and mobile', async ({ page }) => {
  const cards = page.locator('.recent-card');
  await expect(cards.first()).toHaveCSS('border-top-width', '1px');
  for (const width of [1920, 1476, 1366, 390]) {
    await page.setViewportSize({ width, height: 760 });
    const first = await cards.first().boundingBox();
    if (width > 660) expect(first.width).toBeGreaterThanOrEqual(220);
    if (width >= 1476) {
      const fifth = await cards.nth(4).boundingBox();
      const sixth = await cards.nth(5).boundingBox();
      expect(fifth.y).toEqual(first.y);
      expect(sixth.x).toEqual(first.x);
      expect(sixth.y - first.y - first.height).toBeCloseTo((fifth.x - first.x) / 4 - first.width, 0);
    }
    const remainingSpace = await cards.evaluateAll(elements => {
      const [first, ...rest] = elements.map(element => element.getBoundingClientRect());
      const rightEdge = Math.max(first.right, ...rest.filter(box => Math.abs(box.top - first.top) < 1).map(box => box.right));
      return elements[0].parentElement.getBoundingClientRect().right - rightEdge;
    });
    expect(Math.abs(remainingSpace)).toBeLessThan(1);
    const preview = await cards.first().locator('.recent-thumb').boundingBox();
    expect(preview.width / preview.height).toBeCloseTo(1.6);
    const last = await cards.last().boundingBox();
    expect(last.y).toBeGreaterThan(first.y + first.height);
    const overlaps = await cards.evaluateAll(elements => {
      const boxes = elements.map(element => element.getBoundingClientRect());
      return boxes.some((box, index) => boxes.slice(index + 1).some(other =>
        box.left < other.right - 1 && box.right > other.left + 1 &&
        box.top < other.bottom - 1 && box.bottom > other.top + 1));
    });
    expect(overlaps).toBe(false);
    await cards.last().scrollIntoViewIfNeeded();
    await expect(cards.last()).toBeInViewport();
  }
});

test('rightmost project actions leave cards and scroll bounds unchanged', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 960 });
  const library = page.locator('[data-project-scroll]');
  const checkMenu = async (region, card) => {
    const trigger = card.getByRole('button', { name: 'Project actions' });
    await trigger.scrollIntoViewIfNeeded();
    const geometry = () => region.evaluate(node => ({
      scroll: [node.scrollLeft, node.scrollTop, node.scrollWidth, node.scrollHeight, window.scrollX, window.scrollY],
      cards: Array.from(node.querySelectorAll('.recent-card'), el => el.getBoundingClientRect().toJSON()),
    }));
    const before = await geometry();
    await trigger.click();
    const menu = card.getByRole('button', { name: 'Copy link' }).locator('..');
    await expect(menu).toBeInViewport({ ratio: 1 });
    expect(await geometry()).toEqual(before);
    expect(await region.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
    const bounds = await region.boundingBox();
    const box = await menu.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await geometry()).toEqual(before);
  };
  const cards = library.locator('.recent-card');
  await checkMenu(library, cards.nth(4));
  await checkMenu(library, cards.last());
  await page.getByRole('button', { name: 'List view' }).click();
  await checkMenu(library, cards.last());
  await openProjectLibrary(page);
  const dialog = page.getByRole('dialog', { name: 'All Projects' });
  await checkMenu(dialog, dialog.locator('.recent-card').last());
});

test('dashboard actions stay reachable on narrow and short screens', async ({ page, context }) => {
  const shortcuts = page.getByRole('group', { name: 'Dashboard shortcuts' });
  const logout = shortcuts.getByRole('button', { name: 'Log out' });
  for (const width of [1440, 768]) {
    await page.setViewportSize({ width, height: 440 });
    await logout.scrollIntoViewIfNeeded();
    await expect(logout).toBeInViewport({ ratio: 1 });
  }

  const touch = await context.newCDPSession(page);
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 720 });
    const card = page.locator('.recent-card').first();
    const trigger = card.getByRole('button', { name: 'Project actions' });
    await trigger.scrollIntoViewIfNeeded();
    const triggerBox = await trigger.boundingBox();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [
      { x: triggerBox.x + triggerBox.width / 2, y: triggerBox.y + triggerBox.height / 2 },
    ] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const action = card.getByRole('button', { name: 'Rename', exact: true });
    await expect(action).toBeVisible();
    const box = await action.locator('..').boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(11);
    expect(box.x + box.width).toBeLessThanOrEqual(width - 11);
    await expect(action.locator('..')).toBeInViewport({ ratio: 1 });
    const below = triggerBox.y + triggerBox.height + 6;
    const expectedTop = below + box.height <= 720 - 12 ? below : triggerBox.y - 6 - box.height;
    expect(box.y).toBeCloseTo(expectedTop, 0);
    expect(await trigger.boundingBox()).toEqual(triggerBox);
    await trigger.focus();
    await page.keyboard.press('Escape');
    await expect(action).toBeHidden();
    await expect(trigger).toBeFocused();
  }

  await openProjectLibrary(page);
  const dialog = page.getByRole('dialog', { name: 'All Projects' });
  const modalCard = dialog.locator('.recent-card').first();
  await modalCard.getByRole('button', { name: 'Project actions' }).click();
  const menuBox = await modalCard.getByRole('button', { name: 'Rename', exact: true }).locator('..').boundingBox();
  const dialogBox = await dialog.boundingBox();
  expect(menuBox.x).toBeGreaterThan(dialogBox.x);
  expect(menuBox.x + menuBox.width).toBeLessThan(dialogBox.x + dialogBox.width);
  expect(menuBox.y).toBeGreaterThan(dialogBox.y);
  expect(menuBox.y + menuBox.height).toBeLessThan(dialogBox.y + dialogBox.height);
});

test('hover and press give feedback with steady card geometry and visible keyboard focus', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const toolbarButton = page.getByRole('button', { name: 'New Project', exact: true });
  const initial = await toolbarButton.evaluate(button => getComputedStyle(button).backgroundColor);
  await toolbarButton.hover();
  const hovered = await toolbarButton.evaluate(button => getComputedStyle(button).backgroundColor);
  expect(hovered).not.toBe(initial);
  await page.mouse.down();
  expect(await toolbarButton.evaluate(button => getComputedStyle(button).backgroundColor)).not.toBe(hovered);
  await page.mouse.move(2, 2);
  await page.mouse.up();
  const longestTransition = await toolbarButton.evaluate(button => Math.max(
    ...getComputedStyle(button).transitionDuration.split(',').map(duration => parseFloat(duration)),
  ));
  expect(longestTransition).toBeLessThan(0.001);
  const card = page.locator('.recent-card').first();
  const cardBox = await card.boundingBox();
  await card.getByRole('button', { name: /Artwork 0/ }).first().hover();
  expect(await card.boundingBox()).toEqual(cardBox);
  const trigger = card.getByRole('button', { name: 'Project actions' });
  await page.keyboard.press('Tab');
  await trigger.focus();
  await expect(trigger).toHaveCSS('outline-width', '2px');
});

test('project rename preserves edits on failure and allows retry', async ({ page }) => {
  let attempts = 0;
  let releaseRequest;
  const release = new Promise(resolve => { releaseRequest = resolve; });
  await page.route('**/api/project', async route => {
    attempts++;
    if (attempts === 1) {
      await release;
      await route.abort();
    } else {
      await route.fulfill({ json: { success: true } });
    }
  });
  const card = page.locator('.recent-card').first();
  const trigger = card.getByRole('button', { name: 'Project actions' });
  const thumbnail = card.locator('.recent-thumb');
  const initialThumbnail = await thumbnail.boundingBox();
  await trigger.click();
  await card.getByRole('button', { name: 'Rename', exact: true }).click();
  const input = card.getByRole('textbox', { name: 'Project name' });
  await expect(input).toBeFocused();
  expect(await thumbnail.boundingBox()).toEqual(initialThumbnail);
  await input.fill('Renamed artwork');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card.getByRole('button', { name: 'Saving…' })).toBeDisabled();
  await input.press('Enter');
  releaseRequest();
  await expect(card.getByRole('alert')).toContainText('Could not rename');
  expect(await thumbnail.boundingBox()).toEqual(initialThumbnail);
  await expect(input).toHaveValue('Renamed artwork');
  expect(attempts).toBe(1);
  await card.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(card.getByText('Renamed artwork', { exact: true })).toBeVisible();
  await expect(trigger).toBeFocused();
  expect(attempts).toBe(2);
});

test('project filters keep their size and position when selected', async ({ page }) => {
  const buttons = page.getByRole('group', { name: 'Library filters' }).getByRole('button');
  await page.evaluate(() => document.fonts.ready);
  const bounds = () => Promise.all([0, 1, 2, 3].map(index => buttons.nth(index).boundingBox()));
  const initial = await bounds();

  for (const index of [1, 2, 3, 0]) {
    const button = buttons.nth(index);
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(await bounds()).toEqual(initial);
  }
});

test('clearing a search keeps the active dashboard filter', async ({ page }) => {
  const card = page.locator('.recent-card').first();
  await card.getByRole('button', { name: 'Favorite project' }).click();
  const favorites = page.getByRole('button', { name: 'Favorites', exact: true });
  await favorites.click();
  const search = page.getByRole('searchbox', { name: 'Search recent projects' });
  await search.fill('no matching artwork');
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(favorites).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.recent-card')).toHaveCount(1);
});

test('workspace filters and list mode use the real project library', async ({ page }) => {
  const workspaces = page.getByRole('navigation', { name: 'Project workspaces' });
  const garment = workspaces.getByRole('button', { name: 'Garment Extract' });
  const labelStyle = element => {
    const { fontSize, fontWeight, color } = getComputedStyle(element);
    return { fontSize, fontWeight, color };
  };
  const unselectedStyle = await garment.evaluate(labelStyle);
  expect(unselectedStyle.color).not.toBe('rgb(244, 244, 241)');
  await garment.hover();
  await expect(garment).toHaveCSS('color', unselectedStyle.color);
  await page.mouse.down();
  await expect(garment).toHaveCSS('color', unselectedStyle.color);
  await page.mouse.up();
  await page.mouse.move(1, 1);
  await expect(garment).toHaveAttribute('aria-pressed', 'true');
  await expect(garment).toHaveCSS('background-color', 'rgb(26, 28, 30)');
  await expect.poll(() => garment.evaluate(labelStyle)).toEqual({ ...unselectedStyle, color: 'rgb(244, 244, 241)' });
  const library = page.getByRole('region', { name: 'Garment Extract' });
  await expect(library.locator('.recent-card')).toHaveCount(18);
  await library.getByRole('button', { name: 'List view' }).click();
  await expect(library.locator('[data-view="list"]')).toBeVisible();
  await library.getByRole('button', { name: 'Grid view' }).click();
  await expect(library.locator('[data-view="grid"]')).toBeVisible();

  const folders = page.getByRole('navigation', { name: 'Project folders' });
  await folders.getByRole('button', { name: 'Create folder', exact: true }).first().click();
  const createFolder = page.getByRole('form', { name: 'Create folder' });
  await expect(folders.getByRole('textbox', { name: 'Folder name' })).toHaveCount(0);
  const sidebarBox = await page.getByRole('complementary', { name: 'Dashboard navigation' }).boundingBox();
  expect((await createFolder.boundingBox()).x).toBeCloseTo(sidebarBox.x + sidebarBox.width + 8, 0);
  await createFolder.getByRole('textbox', { name: 'Folder name' }).fill('Jersey work');
  await createFolder.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByRole('button', { name: 'All projects', exact: true }).click();
  const card = page.locator('.recent-card').filter({ hasText: 'Artwork 0' });
  await card.getByRole('button', { name: 'Project actions' }).click();
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('desaynclaw:project-folders:')) {
        Storage.prototype.setItem = setItem;
        throw new DOMException('Storage full', 'QuotaExceededError');
      }
      return setItem.call(this, key, value);
    };
  });
  const destination = card.getByRole('combobox', { name: 'Move to folder' });
  const selectedFolder = await destination.selectOption({ label: 'Jersey work' });
  await expect(card.getByRole('alert')).toContainText('Could not save the folder change');
  await expect(destination).toHaveValue(selectedFolder[0]);
  await card.getByRole('button', { name: 'Retry move' }).click();
  await expect(card.getByRole('button', { name: 'Project actions' })).toBeFocused();
  await page.reload();
  await folders.getByRole('button', { name: 'Jersey work', exact: true }).click();
  const folder = page.getByRole('region', { name: 'Jersey work' });
  await expect(folder.locator('.recent-card')).toHaveCount(1);
  await expect(folder.getByRole('button', { name: /Artwork 0/ })).toBeVisible();
  await folders.getByRole('button', { name: 'See all' }).click();
  await page.getByRole('dialog', { name: 'All folders' }).getByRole('button', { name: 'Jersey work', exact: true }).click();
  await folder.getByRole('button', { name: 'Project actions' }).click();
  await folder.getByRole('button', { name: 'Move to Trash' }).click();
  await expect(folder.locator('.recent-card')).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Trash navigation' }).getByRole('button', { name: 'Trash' }).click();
  const trash = page.getByRole('region', { name: 'Trash' });
  await trash.getByRole('button', { name: 'Project actions' }).click();
  await trash.getByRole('button', { name: 'Restore project' }).click();
  await expect(trash.getByText('Trash is empty.')).toBeVisible();
  await folders.getByRole('button', { name: 'Jersey work', exact: true }).click();
  await expect(folder.locator('.recent-card')).toHaveCount(1);

  await folders.getByRole('button', { name: 'See all' }).click();
  const folderDialog = page.getByRole('dialog', { name: 'All folders' });
  const expiry = await folderDialog.locator('time').getAttribute('datetime');
  expect(Date.parse(expiry) - Date.now()).toBeGreaterThan(71 * 60 * 60 * 1000);
  await folderDialog.getByRole('button', { name: 'Close folders' }).click();
  const folderTrigger = folders.getByRole('button', { name: 'Folder actions for Jersey work' });
  await folderTrigger.click();
  const folderActions = folders.getByRole('group', { name: 'Actions for Jersey work' });
  await expect(folderActions.getByRole('button')).toHaveText(['Rename', 'Delete']);
  const triggerBox = await folderTrigger.boundingBox();
  const menuBox = await folderActions.boundingBox();
  expect(menuBox.x).toBeCloseTo(sidebarBox.x + sidebarBox.width + 8, 0);
  expect(menuBox.y).toBeCloseTo(triggerBox.y, 0);
  await folderActions.getByRole('button', { name: 'Rename' }).click();
  await expect(folderDialog).toBeHidden();
  await folders.getByRole('textbox', { name: 'New folder name' }).fill('Jersey archive');
  await folders.getByRole('button', { name: 'Save name' }).click();
  await folders.getByRole('button', { name: 'See all' }).click();
  await expect(folderDialog.locator('time')).toHaveAttribute('datetime', expiry);
  await folderDialog.getByRole('button', { name: 'Close folders' }).click();
  await folders.getByRole('button', { name: 'Folder actions for Jersey archive' }).click();
  await folders.getByRole('group', { name: 'Actions for Jersey archive' }).getByRole('button', { name: 'Delete' }).click();
  await expect(folderDialog).toBeHidden();
  await folders.getByRole('button', { name: 'Delete folder', exact: true }).click();
  await expect(folders.getByText('Folders expire after 3 days.')).toBeVisible();
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Project actions' }).click();
  await card.getByRole('button', { name: 'Move to Trash' }).click();
  await page.getByRole('button', { name: 'Trash', exact: true }).click();
  await trash.getByRole('button', { name: 'Restore all' }).click();
  await expect(trash.getByText('Trash is empty.')).toBeVisible();
});

test('dashboard migrates existing folders and removes expired ones', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('desaynclaw:project-folders:projects-scroll-user', JSON.stringify([
    { id: 'folder:legacy', name: 'Legacy folder', projectIds: [] },
    { id: 'folder:expired', name: 'Expired folder', projectIds: [], expiresAt: Date.now() - 1000 },
  ])));
  await page.reload();
  const folders = page.getByRole('navigation', { name: 'Project folders' });
  await expect(folders.getByRole('button', { name: 'Legacy folder', exact: true })).toBeVisible();
  await expect(folders.getByRole('button', { name: 'Expired folder' })).toHaveCount(0);
  await folders.getByRole('button', { name: 'See all' }).click();
  await expect(page.getByRole('dialog', { name: 'All folders' }).locator('time')).toHaveAttribute('datetime', /T/);
});

test('the sidebar caps folder rows and See all can open a folder outside the cap', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('desaynclaw:project-folders:projects-scroll-user', JSON.stringify(
    Array.from({ length: 12 }, (_, index) => ({ id: `folder:${index}`, name: `Sample folder ${index + 1}`, projectIds: [] })),
  )));
  await page.reload();
  const folders = page.getByRole('navigation', { name: 'Project folders' });
  await expect(folders.getByRole('button', { name: /^Sample folder \d+$/ })).toHaveCount(3);
  await folders.getByRole('button', { name: 'See all' }).click();
  const allFolders = page.getByRole('dialog', { name: 'All folders' });
  await expect(allFolders.getByRole('button', { name: /^Sample folder \d+$/ })).toHaveCount(12);
  await allFolders.getByRole('button', { name: 'Sample folder 12', exact: true }).click();
  await expect(folders.getByRole('button', { name: 'Sample folder 12', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(folders.getByRole('button', { name: /^Sample folder \d+$/ })).toHaveCount(3);
  await page.setViewportSize({ width: 1366, height: 680 });
  await expect(folders.getByRole('button', { name: /^Sample folder \d+$/ })).toHaveCount(2);
  await expect(page.getByRole('region', { name: 'Feature spotlight' })).toBeInViewport({ ratio: 1 });
});

test('dashboard help opens above the question mark and closes with Escape', async ({ page }) => {
  const trigger = page.getByRole('button', { name: 'Help and support', exact: true });
  await trigger.click();
  const support = page.getByRole('group', { name: 'Support options' });
  await expect(support.getByRole('link', { name: 'Contact support' })).toHaveAttribute('href', 'https://m.me/105884602605306');
  await expect(support.getByRole('link', { name: 'support@desaynclaw.com' })).toHaveAttribute('href', 'mailto:support@desaynclaw.com');
  const triggerBox = await trigger.boundingBox();
  const menuBox = await support.boundingBox();
  expect(triggerBox.y - menuBox.y - menuBox.height).toBeCloseTo(8, 0);
  expect(menuBox.x + menuBox.width - triggerBox.x - triggerBox.width).toBeCloseTo(0, 0);
  await page.keyboard.press('Escape');
  await expect(support).toBeHidden();
  const orbit = page.getByRole('dialog', { name: 'DesaynClaw Orbit', exact: true });
  await expect(orbit).toHaveCount(0);
  await trigger.click();
  await support.getByRole('button', { name: 'DesaynClaw Orbit' }).click();
  await expect(orbit).toBeVisible();
  await expect(orbit.locator('video')).toHaveJSProperty('paused', true);
  await orbit.getByRole('button', { name: 'Close announcement' }).click();
  await expect(orbit).toHaveCount(0);
});

test('dashboard workspace menu opens the existing plans dialog', async ({ page }) => {
  await page.route('**/rest/v1/credit_logs*', route => route.fulfill({ json: [] }));
  await page.getByRole('button', { name: /Workspace menu for/ }).click();
  const menu = page.getByRole('group', { name: 'Workspace options' });
  await expect(menu).toContainText('scroll@example.test');
  await menu.getByRole('button', { name: 'Plans & pricing' }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByText('Get More Traces', { exact: true })).toBeVisible();
  const modal = page.locator('.top-up-modal');
  for (const [width, height] of [[1920, 960], [1366, 650], [1024, 560], [800, 600], [390, 740]]) {
    await page.setViewportSize({ width, height });
    await modal.getByRole('tab', { name: 'Plans', exact: true }).click();
    const plans = modal.getByRole('heading', { name: 'Plans & Pricing' });
    const plansBox = await plans.boundingBox();
    const modalBox = await modal.boundingBox();
    expect(modalBox.x).toBeGreaterThanOrEqual(8);
    expect(modalBox.y).toBeGreaterThanOrEqual(8);
    expect(modalBox.x + modalBox.width).toBeLessThanOrEqual(width - 8);
    expect(modalBox.y + modalBox.height).toBeLessThanOrEqual(height - 8);
    if (width === 1920) expect(modalBox.width).toBeCloseTo(1080);
    const body = modal.locator('.top-up-modal-body');
    expect(await body.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    if (width >= 1024) {
      const actions = modal.locator('.top-up-plan-button');
      const rows = await actions.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().top));
      expect(Math.max(...rows) - Math.min(...rows)).toBeLessThanOrEqual(1);
      await expect(actions.last()).toBeInViewport({ ratio: 1 });
    }
    const cardBoxes = await modal.locator('.top-up-plan-card').evaluateAll(cards =>
      cards.map(card => card.getBoundingClientRect().toJSON()));
    for (const [index, card] of cardBoxes.entries()) {
      for (const other of cardBoxes.slice(index + 1)) {
        expect(card.right <= other.left || card.bottom <= other.top).toBe(true);
      }
    }
    if (width === 1920) {
      const cards = await modal.locator('.top-up-pricing-table').boundingBox();
      const bottomGap = modalBox.y + modalBox.height - cards.y - cards.height;
      expect(bottomGap).toBeGreaterThanOrEqual(0);
      expect(bottomGap).toBeLessThanOrEqual(20);
    }
    const lastPlan = modal.getByRole('button', { name: 'Select Plan', exact: true }).last();
    await lastPlan.scrollIntoViewIfNeeded();
    await expect(lastPlan).toBeInViewport({ ratio: 1 });
    const fontSize = await plans.evaluate(heading => getComputedStyle(heading).fontSize);
    await modal.getByRole('tab', { name: 'Activity', exact: true }).click();
    const activity = modal.getByRole('heading', { name: 'Claw Activity' });
    const activityBox = await activity.boundingBox();
    expect(Math.abs(activityBox.x - plansBox.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(activityBox.y - plansBox.y)).toBeLessThanOrEqual(1);
    await expect(activity).toHaveCSS('font-size', fontSize);
    const activityModalBox = await modal.boundingBox();
    expect(activityModalBox.width).toBeCloseTo(modalBox.width);
    expect(Math.abs(activityModalBox.height - modalBox.height)).toBeLessThanOrEqual(1);
  }
});

test('changing currency keeps the pricing modal fixed while loading and after conversion', async ({ page }) => {
  let release;
  let pending;
  await page.route('**/api/pricing/local*', async route => {
    const currency = new URL(route.request().url()).searchParams.get('currency') || 'PHP';
    if (pending) await pending;
    await route.fulfill({ json: {
      country: 'PH', currency, displayCurrency: currency, baseCurrency: 'PHP',
      rate: currency === 'IDR' ? 276.321 : 1, estimated: currency !== 'PHP',
    } });
  });
  await page.getByRole('button', { name: /Workspace menu for/ }).click();
  await page.getByRole('button', { name: 'Plans & pricing' }).click();
  const modal = page.locator('.top-up-modal');
  const select = modal.getByLabel('Display currency');
  await expect(select).toBeEnabled();
  await expect(modal.locator('.top-up-plan-card')).toHaveCount(4);
  for (const [width, height] of [[1440, 900], [1024, 560], [390, 740]]) {
    await page.setViewportSize({ width, height });
    const bounds = await modal.boundingBox();
    for (const currency of ['IDR', 'PHP']) {
      pending = new Promise(resolve => { release = resolve; });
      try {
        await select.selectOption(currency);
        await expect(select).toBeDisabled();
        expect(await modal.boundingBox()).toEqual(bounds);
      } finally {
        release();
      }
      await expect(select).toBeEnabled();
      await expect(select).toHaveValue(currency);
      expect(await modal.boundingBox()).toEqual(bounds);
      if (width >= 1024) {
        const body = modal.locator('.top-up-modal-body');
        expect(await body.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      }
    }
  }
});

test('dashboard More shows the existing social links', async ({ page }) => {
  const trigger = page.getByRole('button', { name: 'More', exact: true });
  await trigger.click();
  const socials = page.getByRole('group', { name: 'Follow DesaynClaw' });
  await expect(socials.getByRole('link')).toHaveText(['Facebook', 'Instagram', 'Founder on LinkedIn']);
  await expect(socials.getByRole('link', { name: 'Instagram' })).toHaveAttribute('href', 'https://www.instagram.com/desaynclaw/');
  const triggerBox = await trigger.boundingBox();
  const menuBox = await socials.boundingBox();
  expect(menuBox.x - triggerBox.x - triggerBox.width).toBeCloseTo(8, 0);
  await page.keyboard.press('Escape');
  await expect(socials).toBeHidden();
});

test('dashboard favorites survive reload and can be removed from the Favorites tab', async ({ page }) => {
  const card = page.locator('.recent-card').filter({ hasText: 'Artwork 0' });
  const star = card.getByRole('button', { name: 'Favorite project' });
  const favorites = page.getByRole('button', { name: 'Favorites', exact: true });
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await favorites.click();
  await expect(page.locator('.recent-card')).toHaveCount(1);
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await star.click();
  await expect(page.getByText('Star a project to add it to Favorites.')).toBeVisible();
});

test('project actions copy the workspace URL and toggle Favorites', async ({ page }) => {
  // Leave room to open below the first card without scrolling the library.
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async value => { sessionStorage.setItem('copied-project-url', value); },
    } });
  });
  const card = page.locator('.recent-card').filter({ hasText: 'Artwork 0' });
  const actions = card.getByRole('button', { name: 'Project actions' });
  await actions.click();
  const copyLink = card.getByRole('button', { name: 'Copy link' });
  const cardBox = await card.boundingBox();
  const menuBox = await copyLink.locator('..').boundingBox();
  expect(menuBox.y).toBeGreaterThan(cardBox.y + cardBox.height);
  expect(menuBox.x).toBeCloseTo((await actions.boundingBox()).x, 0);
  await expect(card.getByText(/Created /)).toBeVisible();
  await card.getByRole('button', { name: 'Copy link' }).click();
  await expect(card.getByRole('status')).toHaveText('Link copied');
  expect(await page.evaluate(() => sessionStorage.getItem('copied-project-url'))).toBe(new URL('/workspace/project-0', page.url()).href);
  await card.getByRole('button', { name: 'Add to Favorites' }).click();
  await expect(card.getByRole('button', { name: 'Remove from Favorites' })).toBeVisible();
});

test('dashboard can undo moving a project to Trash', async ({ page }) => {
  const card = page.locator('.recent-card').filter({ hasText: 'Artwork 0' });
  const search = page.getByRole('searchbox', { name: 'Search recent projects' });
  await search.fill('Artwork 0');
  await page.getByRole('button', { name: 'List view' }).click();
  await card.getByRole('button', { name: 'Project actions' }).click();
  await card.getByRole('button', { name: 'Move to Trash' }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByText('Moved “Artwork 0” to Trash.')).toBeVisible();
  await page.getByRole('button', { name: 'Favorites', exact: true }).click();
  await page.getByRole('button', { name: 'Grid view' }).click();
  await search.fill('Another search');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(card.getByRole('button', { name: /Artwork 0/ })).toBeFocused();
  await expect(search).toHaveValue('Artwork 0');
  await expect(page.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true');
});

test('Expiring soon sorts by deadline and shows relative dates', async ({ page }) => {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(12, 0, 0, 0);
  const projects = [tomorrow.toISOString(), new Date(Date.now() + 1000 * 30).toISOString()]
    .map((expires_at, i) => ({ id: `expiry-${i}`, name: `Deadline ${i}`, trace_type: 'mockup', expires_at }));
  await page.route('**/rest/v1/projects?**', route => route.fulfill({ json: projects }));
  await page.reload();
  await page.getByRole('group', { name: 'Library filters' }).getByRole('button', { name: 'Expiring soon' }).click();
  const cards = page.locator('.recent-card');
  await expect(cards.first()).toContainText('Deadline 1');
  await expect(cards.last()).toContainText('Expires tomorrow');
});

test('dashboard removes an expired project while the page stays open', async ({ page }) => {
  const start = new Date('2026-12-07T12:00:00');
  await page.clock.install({ time: start });
  const expires_at = new Date(start.getTime() + 60_000).toISOString();
  await page.route('**/rest/v1/projects?**', route => route.fulfill({ json: [
    { id: 'near-deadline', name: 'Nearly expired', expires_at, trace_type: 'mockup' },
  ] }));
  await page.reload();
  const card = page.locator('.recent-card').filter({ hasText: 'Nearly expired' });
  await expect(card).toContainText('Expires today');
  await page.clock.fastForward(90_000);
  await expect(card).toHaveCount(0);
});

test('Google Drive checks and retries keep the dashboard sidebar stationary', async ({ page }) => {
  const sidebar = page.getByLabel('Dashboard navigation', { exact: true });
  const drive = sidebar.getByRole('navigation', { name: 'Integrations' });
  const measure = () => sidebar.locator('nav, nav[aria-label="Integrations"] > :last-child, section[aria-label="Feature spotlight"]')
    .evaluateAll(items => items.map(item => {
      const { x, y, width, height } = item.getBoundingClientRect();
      return { name: item.getAttribute('aria-label') || 'Drive control', x, y, width, height };
    }));

  for (const [width, height] of [[1920, 1080], [1366, 768], [800, 640], [390, 844]]) {
    await page.setViewportSize({ width, height });
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route('**/api/integrations/status', async route => {
      await pending;
      await route.fulfill({ status: 503, json: { error: 'Temporary error' } });
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    if (width <= 660) {
      const menu = sidebar.getByRole('button', { name: 'Menu', exact: true });
      await expect(menu).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('.recent-card').first()).toBeInViewport();
      await menu.click();
      await expect(menu).toHaveAttribute('aria-expanded', 'true');
    }
    await expect(drive.getByRole('button')).toBeDisabled();
    await page.evaluate(() => document.fonts.ready);
    const before = await measure();
    release();
    const retry = drive.getByRole('button', { name: /Retry Google Drive/ });
    await expect(retry).toBeEnabled();
    expect(await measure()).toEqual(before);

    await page.route('**/api/integrations/status', route => route.fulfill({ json: {
      googleDrive: { connected: true, email: 'long-account-name-for-layout@example.test' },
    } }));
    await retry.click();
    await expect(drive.getByRole('link', { name: /Open Google Drive/ })).toBeVisible();
    expect(await measure()).toEqual(before);
  }
});

test('dashboard offers to connect an unlinked Google Drive account', async ({ page }) => {
  const shortcut = page.getByRole('link', { name: 'Connect Google Drive' });
  await expect(shortcut).toHaveAttribute('href', '/api/integrations/google-drive/connect?next=%2F');
});

test('dashboard opens the connected Google Drive exports folder in a new tab', async ({ page, context }) => {
  const driveUrl = 'https://drive.google.com/drive/folders/exports-folder';
  await page.route('**/api/integrations/status', route => route.fulfill({ json: { configured: { googleDrive: true }, googleDrive: { connected: true, rootFolderId: 'exports-folder', email: 'drive@example.test' } } }));
  await context.route(driveUrl, route => route.fulfill({ body: 'Google Drive' }));
  await page.reload();
  const shortcut = page.getByRole('navigation', { name: 'Integrations' })
    .getByRole('link', { name: 'Open Google Drive' });
  await expect(shortcut).toContainText('drive@example.test');
  const [driveTab] = await Promise.all([page.waitForEvent('popup'), shortcut.click()]);
  await expect(driveTab).toHaveURL(driveUrl);
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
});

test('garment Retry requests only the selected refunded side', async ({ page }) => {
  const id = '180e473f-b413-43a7-9f55-3593f7896118';
  const attemptId = '7a0a3d80-05a7-4501-8eb0-03fbb68ce61c';
  const replacementId = '687c1032-5562-4fd2-9998-e4561389ce98';
  let retried = false;
  await page.route('**/api/garment-pair**', route => {
    if (route.request().method() === 'PATCH') {
      expect(route.request().postDataJSON()).toEqual({ id, side: 'front', attemptId });
      retried = true;
      return route.fulfill({ status: 202, json: { side: 'front', attemptId: replacementId } });
    }
    return route.fulfill({ json: { sides: [
      { side: 'front', status: retried ? 'processing' : 'refunded', attemptId: retried ? replacementId : attemptId,
        projectId: 'front-project', project: { id: 'front-project', trace_type: 'mockup', original_image_url: '/favicon.ico' } },
      { side: 'back', status: 'refund_pending', projectId: 'back-project' },
    ] } });
  });
  await page.goto(`/garment-pair/${id}?side=front`);
  const retry = page.getByRole('button', { name: 'Retry Front · 1 Claw' });
  await expect(page.getByRole('link', { name: 'Download front crop' })).toBeVisible();
  await retry.click();
  await expect(retry).toBeHidden();
  expect(retried).toBe(true);
});

test('project preview opens by Space or menu and preserves the current library', async ({ page }) => {
  await page.route('**/rest/v1/projects*', route => route.fulfill({ json: [{
    id: 'jersey', name: 'Team Jersey', trace_type: 'mockup', created_at: new Date().toISOString(),
    original_image_url: 'https://example.test/crop.png', generated_image_url: 'https://example.test/result.png',
    svg_url: 'https://example.test/output.svg',
  }] }));
  await page.route('**/api/proxy?*', route => route.fulfill({ path: 'public/favicon-feature.png', contentType: 'image/png' }));
  await page.reload();
  const card = page.locator('.recent-card').filter({ hasText: 'Team Jersey' }).first();
  await card.hover();
  await page.keyboard.press('Space');
  const preview = page.getByRole('dialog', { name: 'Project preview' });
  await expect(preview).toBeVisible();
  await expect(preview.getByText(/×.*px/)).toBeVisible();
  await preview.getByRole('button', { name: 'Extract', exact: true }).click();
  await expect(preview.getByRole('img', { name: 'Extract' })).toHaveAttribute('src', /result.png/);
  await expect(preview.getByText(/SVG · PSD/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();
  await openProjectLibrary(page);
  const all = page.getByRole('dialog', { name: 'All Projects' });
  await all.getByRole('button', { name: 'Project actions' }).click();
  await all.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(preview).toBeVisible();
  await preview.getByRole('button', { name: 'Close preview' }).click();
  await expect(all).toBeVisible();
});

test('expiry review only backs up chosen outputs and retries the failed item', async ({ page }) => {
  const projects = [1,2,3,4].map(i => ({
    id: 'team-'+i, name: 'Team '+i, trace_type: 'mockup', created_at: new Date().toISOString(),
    expires_at: new Date(Date.now()+i*3600000).toISOString(), generated_image_url: i===4 ? 'REFUNDED' : 'https://example.test/result.png',
  }));
  await page.route('**/rest/v1/projects*', route => route.fulfill({ json: projects }));
  await page.route('**/api/integrations/status', route => route.fulfill({ json: { googleDrive: { connected: true } } }));
  const sent = [];
  await page.route('**/api/integrations/google-drive/export', route => {
    sent.push(route.request().postDataJSON().projectId);
    return sent.length === 2 ? route.fulfill({ status: 503, json: {error:'Service busy'} }) : route.fulfill({ json: { success: true } });
  });
  await page.reload();
  await page.getByRole('button',{name:'Review projects'}).click();
  const dialog = page.getByRole('dialog',{ name: 'Expiring projects' });
  await expect(dialog.getByRole('checkbox')).toHaveCount(3);
  await dialog.getByRole('checkbox').last().uncheck();
  expect(sent).toEqual([]);
  await dialog.getByRole('button',{name:'Save 2 to Drive'}).click();
  await expect(dialog.getByRole('alert')).toHaveText('Service busy');
  await dialog.getByRole('button',{name:'Save 1 to Drive'}).click();
  await expect(dialog.getByText('2 saved to Drive')).toBeVisible();
  expect(sent).toEqual(['team-1','team-2','team-2']);
});

test('project preview supports saved Design Extract layers and both garment sides', async ({ page }) => {
  const created_at = new Date().toISOString();
  const pair = { id: 'paired', name: 'Kit', trace_type: 'mockup', garment_pair_role: 'pair', created_at };
  const design = { id: 'layers', name: 'Artwork layers', trace_type: 'design_extract', created_at };
  const image = { path: 'public/favicon-feature.png', contentType: 'image/png' };
  await page.route('**/rest/v1/projects*', route => route.fulfill({ json: [pair] }));
  await page.route('**/api/design-extract?scope=access', route => route.fulfill({ json: { enabled: true } }));
  await page.route('**/api/design-extract?offset=0', route => route.fulfill({ json: { projects: [design] } }));
  await page.route('**/api/design-extract/layers', route => route.fulfill({ json: { project: {
    ...design, source_url: 'https://example.test/original.png',
    manifest: { layers: [{ name: 'Badge', url: 'https://example.test/layer.png', width: 215, height: 410 }] },
  } } }));
  await page.route('https://example.test/**', route => route.fulfill(image));
  await page.route('**/api/proxy?*', route => route.fulfill(image));
  await page.route('**/api/garment-pair**', route => {
    expect(route.request().method()).toBe('GET');
    expect(route.request().url()).toContain('scope=preview&id=paired');
    return route.fulfill({ json: { sides: ['back', 'front'].map(side => ({
      garment_pair_role: side, original_image_url: 'https://example.test/' + side + '.png',
    })) } });
  });
  await page.reload();
  const preview = page.getByRole('dialog', { name: 'Project preview' });
  await page.locator('.recent-card').filter({ hasText: 'Artwork layers' }).getByLabel('Preview project').click();
  await preview.getByRole('button', { name: 'Badge' }).press('Space');
  await expect(preview.getByText('215 × 410 px')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('.recent-card').filter({ hasText: 'Kit' }).getByLabel('Preview project').click();
  await expect(preview.getByRole('img', { name: 'Front · Original' })).toBeVisible();
  await preview.getByRole('button', { name: 'Back · Original' }).click();
  await expect(preview.getByRole('img', { name: 'Back · Original' })).toHaveAttribute('src', /back.png/);
});

test('expiry reminder limits the review window and can stop after the current Drive save', async ({ page }) => {
  const projects = Array.from({ length: 10 }, (_, i) => ({
    id: 'item-' + i, name: 'Item ' + i, trace_type: 'pattern', created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + (i === 9 ? 25 : i + 1) * 3600000).toISOString(),
    svg_url: 'https://example.test/pattern.svg',
  }));
  await page.route('**/rest/v1/projects*', route => route.fulfill({ json: projects }));
  await page.route('**/api/integrations/status', route => route.fulfill({ json: { googleDrive: { connected: true } } }));
  const sent = [];
  let finish;
  const hold = new Promise(resolve => { finish = resolve; });
  await page.route('**/api/integrations/google-drive/export', async route => {
    sent.push(route.request().postDataJSON().projectId);
    await hold;
    await route.fulfill({ json: { success: true } });
  });
  await page.reload();
  const review = page.getByRole('button', { name: 'Review projects' });
  await review.click();
  const dialog = page.getByRole('dialog', { name: 'Expiring projects' });
  await expect(dialog.getByRole('checkbox')).toHaveCount(9);
  await expect(dialog.getByRole('checkbox').last()).toBeDisabled();
  await dialog.getByRole('button', { name: 'Save 8 to Drive' }).click();
  await dialog.getByRole('button', { name: 'Stop after current' }).click();
  finish();
  await expect(dialog.getByText('1 saved to Drive')).toBeVisible();
  expect(sent).toEqual(['item-0']);
  await page.keyboard.press('Escape');
  const firstCard = page.locator('.recent-card').first();
  const widths = [320, 390, 1024, 1152, 1366, 1440, 1920];
  await page.locator('[data-project-scroll]').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  const reminder = page.getByRole('region', { name: 'Expiring projects reminder' });
  const viewSwitch = page.getByRole('group', { name: 'Project view' });
  const filters = page.getByRole('group', { name: 'Library filters' });
  const positions = new Map();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    await expect(review).toBeVisible();
    const box = await reminder.boundingBox();
    const view = await viewSwitch.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(view.x);
    expect(Math.abs(box.y + box.height / 2 - view.y - view.height / 2)).toBeLessThan(1);
    expect(await review.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    if (width >= 1440) expect(box.width).toBeLessThanOrEqual(570);
    if (width >= 1152) expect(box.x).toBeGreaterThan((await filters.boundingBox()).x + (await filters.boundingBox()).width);
    positions.set(width, [await firstCard.boundingBox(), view, await filters.boundingBox()]);
  }
  await page.getByRole('button', { name: 'Dismiss expiry reminder' }).click();
  await expect(review).toHaveCount(0);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    expect([await firstCard.boundingBox(), await viewSwitch.boundingBox(), await filters.boundingBox()],
      `Library moved at ${width}px`).toEqual(positions.get(width));
  }
  await page.getByRole('button', { name: 'Expiring soon', exact: true }).last().click();
  await review.click();
  await expect(dialog.getByText('Item 9', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Item 0', { exact: true })).toHaveCount(0);
});

test('expiry review skips current Drive backups and respects the retry window', async ({ page }) => {
  const project = {
    trace_type: 'mockup', name: 'Export', created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 3600000).toISOString(), generated_image_url: 'https://example.test/output.png',
    google_drive_folder_url: 'https://drive.google.com/drive/folders/example',
    google_drive_exported_at: new Date(Date.now() - 60000).toISOString(), google_drive_export_signature: 'gdrive:v2:example',
  };
  await page.route('**/rest/v1/projects*', route => route.fulfill({ json: [
    { ...project, id: 'saved' }, { ...project, id: 'edited', name: 'Edited export', updated_at: new Date().toISOString() },
  ] }));
  await page.route('**/api/integrations/status', route => route.fulfill({ json: { googleDrive: { connected: true } } }));
  await page.route('**/api/integrations/google-drive/export', route => {
    expect(route.request().postDataJSON().projectId).toBe('edited');
    return route.fulfill({ status: 429, headers: { 'Retry-After': '2' }, json: { error: 'Rate limit' } });
  });
  await page.reload();
  await page.getByRole('button', { name: /^Notifications/ }).click();
  const notice = page.getByRole('region', { name: 'Notifications' });
  await expect(notice).toContainText('1 project expires within 24 hours');
  await expect(notice).toContainText('Edited export');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Review projects' }).click();
  const save = page.getByRole('button', { name: 'Save 1 to Drive' });
  await save.click();
  await expect(save).toBeDisabled();
  await expect(page.getByText(/Drive save limit reached/)).toBeVisible();
  await expect(save).toBeEnabled();
});

test('project preview browses many layers on desktop and mobile without moving the modal', async ({ page }) => {
  const design = {
    id: 'layer-browser', name: 'Tropical tournament jersey with a very long project name',
    trace_type: 'design_extract', created_at: new Date().toISOString(),
  };
  const layers = Array.from({ length: 32 }, (_, i) => ({
    name: 'Graphic ' + (i + 1), url: 'https://example.test/graphic-' + (i + 1) + '.png',
    width: 600 + i, height: 720,
  }));
  const requested = new Set();
  await page.route('**/rest/v1/projects*', route => route.fulfill({ json: [] }));
  await page.route('**/api/design-extract?scope=access', route => route.fulfill({ json: { enabled: true } }));
  await page.route('**/api/design-extract?offset=0', route => route.fulfill({ json: { projects: [design] } }));
  await page.route('**/api/design-extract/layer-browser', route => route.fulfill({ json: { project: {
    ...design, source_url: 'https://example.test/source.png', manifest: { layers },
  } } }));
  await page.route('https://example.test/**', route => {
    requested.add(route.request().url());
    return route.fulfill({ path: 'public/favicon-feature.png', contentType: 'image/png' });
  });
  await page.reload();
  await page.getByRole('button', { name: 'Preview project' }).click();
  const modal = page.getByRole('dialog', { name: 'Project preview' });
  const files = modal.getByRole('group', { name: 'Preview files' });
  await expect(modal.getByRole('combobox')).toHaveCount(0);
  await expect(files.getByRole('button')).toHaveCount(33);
  await expect.poll(() => requested.has(layers[0].url)).toBe(true);
  expect(requested.has(layers[31].url)).toBe(false);
  const original = files.getByRole('button', { name: 'Original', exact: true });
  const last = files.getByRole('button', { name: 'Graphic 32', exact: true });
  const first = files.getByRole('button', { name: 'Graphic 1', exact: true });
  const next = modal.getByRole('button', { name: 'Next file' });
  for (const [width, height] of [[1366, 768], [1024, 600], [390, 800], [320, 568], [640, 360]]) {
    await page.setViewportSize({ width, height });
    await expect(modal.getByRole('button', { name: 'Open workspace' })).toBeInViewport({ ratio: 1 });
    expect(await modal.evaluate(el => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const before = await modal.boundingBox();
    await next.click();
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await first.press('End');
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport({ ratio: 0.99 });
    await expect(modal.getByRole('img', { name: 'Graphic 32' })).toHaveAttribute('src', layers[31].url);
    await expect(next).toBeDisabled();
    await last.press('Home');
    await expect(original).toBeFocused();
    await expect(original).toHaveAttribute('aria-pressed', 'true');
    expect(await modal.boundingBox()).toEqual(before);
  }
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
});

test('Garment upload shows only the logo and waits for storage before opening', async ({ page }) => {
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  await page.route('**/api/upload-url', async route => {
    await waiting;
    await route.fulfill({ status: 503, json: { error: 'Upload unavailable' } });
  });
  await page.locator('input[type=file][accept="image/*"]').setInputFiles('public/favicon-feature.png');
  const picker = page.getByRole('dialog', { name: 'Choose a workspace' });
  await picker.locator('[data-workspace-card="garment"]').click();
  await page.getByRole('button', { name: /Select Image & Create/ }).click();
  const transfer = page.getByRole('dialog', { name: 'Opening Garment Extract' });
  try {
    await expect(transfer.getByRole('status')).toHaveAccessibleName('Uploading artwork');
    await expect(transfer.locator("svg")).toBeVisible();
    await expect(transfer).toHaveText("");
    await page.keyboard.press('Escape');
    await expect(transfer).toBeVisible();
  } finally {
    release();
  }
  await expect(transfer).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Retry upload' })).toBeVisible();
});
