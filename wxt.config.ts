import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  publicDir: 'public',
  outDir: 'dist',
  manifest: ({ browser }) => {
    const isFirefox = browser === 'firefox';

    const common = {
      name: '__MSG_extName__',
      description: '__MSG_extDesc__',
      default_locale: 'en',
      author: 'Troray',
      homepage_url: 'https://github.com/Troray',
      icons: {
        16: 'icons/icon16.png',
        32: 'icons/icon32.png',
        48: 'icons/icon48.png',
        128: 'icons/icon128.png',
      },
      action: {
        default_title: '__MSG_extTitle__',
        default_icon: {
          16: 'icons/icon16.png',
          32: 'icons/icon32.png',
          48: 'icons/icon48.png',
          128: 'icons/icon128.png',
        },
      },
    };

    if (isFirefox) {
      return {
        ...common,
        permissions: [
          'storage',
          'webRequest',
          'webRequestBlocking',
          'downloads',
          'activeTab',
          '<all_urls>',
        ],
        browser_specific_settings: {
          gecko: {
            id: 'harpocket@troray.github.io',
            strict_min_version: '140.0',
            data_collection_permissions: {
              required: ['none'],
            },
          },
          gecko_android: {
            strict_min_version: '142.0',
          },
        },
      };
    }

    return {
      ...common,
      permissions: [
        'storage',
        'debugger',
        'downloads',
        'activeTab',
        'tabs',
        'offscreen',
      ],
      host_permissions: ['<all_urls>'],
    };
  },
});
