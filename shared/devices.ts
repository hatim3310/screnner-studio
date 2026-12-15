export type DeviceCategory =
  | 'foldable'
  | 'mobile'
  | 'tablet'
  | 'laptop'
  | 'desktop'
  | 'tv-social';

export interface FoldConfig {
  axis: 'vertical' | 'horizontal';
  foldPositionPercent: number;
  state: 'unfolded' | 'cover';
  hingeWidthPx: number;
}

export interface DevicePreset {
  id: string;
  name: string;
  shortName: string;
  category: DeviceCategory;
  width: number;
  height: number;
  defaultDpr: number;
  isMobile: boolean;
  hasTouch: boolean;
  isFoldable: boolean;
  foldConfig?: FoldConfig;
  userAgent: string;
  aspectRatio: string;
  specLabel: string;
  isCustom?: boolean;
}

export interface DevicePack {
  id: string;
  name: string;
  description: string;
  deviceIds: string[];
}

const UA_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1';
const UA_IPAD =
  'Mozilla/5.0 (iPad; CPU OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1';
const UA_ANDROID_MOBILE =
  'Mozilla/5.0 (Linux; Android 15; SM-S938B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Mobile Safari/537.36';
const UA_ANDROID_FOLD =
  'Mozilla/5.0 (Linux; Android 15; SM-F956B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Mobile Safari/537.36';
const UA_DESKTOP_WIN =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';
const UA_DESKTOP_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7_2) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';

export const CATEGORY_LABELS: Record<DeviceCategory, string> = {
  foldable: 'Foldables',
  mobile: 'Smartphones',
  tablet: 'Tablets',
  laptop: 'Laptops',
  desktop: 'Desktops & 4K',
  'tv-social': 'TV & Social',
};

export const DEVICE_PRESETS: readonly DevicePreset[] = [
  // FOLDABLES (iPhone Fold first-class + Samsung + Pixel)
  {
    id: 'iphone-fold-unfolded',
    name: 'iPhone Fold (Unfolded)',
    shortName: 'iPhone Fold Open',
    category: 'foldable',
    width: 780,
    height: 844,
    defaultDpr: 3,
    isMobile: true,
    hasTouch: true,
    isFoldable: true,
    foldConfig: {
      axis: 'vertical',
      foldPositionPercent: 50,
      state: 'unfolded',
      hingeWidthPx: 12,
    },
    userAgent: UA_IPHONE,
    aspectRatio: '13:14',
    specLabel: '7.8" Inner OLED · Fold Axis',
  },
  {
    id: 'iphone-fold-cover',
    name: 'iPhone Fold (Cover)',
    shortName: 'iPhone Fold Cover',
    category: 'foldable',
    width: 390,
    height: 844,
    defaultDpr: 3,
    isMobile: true,
    hasTouch: true,
    isFoldable: true,
    foldConfig: {
      axis: 'vertical',
      foldPositionPercent: 0,
      state: 'cover',
      hingeWidthPx: 0,
    },
    userAgent: UA_IPHONE,
    aspectRatio: '19.5:9',
    specLabel: '5.5" Outer Cover OLED',
  },
  {
    id: 'galaxy-z-fold-6-unfolded',
    name: 'Galaxy Z Fold 6 (Unfolded)',
    shortName: 'Z Fold 6 Open',
    category: 'foldable',
    width: 717,
    height: 840,
    defaultDpr: 3,
    isMobile: true,
    hasTouch: true,
    isFoldable: true,
    foldConfig: {
      axis: 'vertical',
      foldPositionPercent: 50,
      state: 'unfolded',
      hingeWidthPx: 14,
    },
    userAgent: UA_ANDROID_FOLD,
    aspectRatio: '6:7',
    specLabel: '7.6" Dynamic AMOLED 2X',
  },
  {
    id: 'galaxy-z-fold-6-cover',
    name: 'Galaxy Z Fold 6 (Cover)',
    shortName: 'Z Fold 6 Cover',
    category: 'foldable',
    width: 344,
    height: 882,
    defaultDpr: 3,
    isMobile: true,
    hasTouch: true,
    isFoldable: true,
    foldConfig: {
      axis: 'vertical',
      foldPositionPercent: 0,
      state: 'cover',
      hingeWidthPx: 0,
    },
    userAgent: UA_ANDROID_FOLD,
    aspectRatio: '22:9',
    specLabel: '6.3" Narrow Cover Display',
  },
  {
    id: 'galaxy-z-flip-6',
    name: 'Galaxy Z Flip 6 (Unfolded)',
    shortName: 'Z Flip 6',
    category: 'foldable',
    width: 412,
    height: 915,
    defaultDpr: 3,
    isMobile: true,
    hasTouch: true,
    isFoldable: true,
    foldConfig: {
      axis: 'horizontal',
      foldPositionPercent: 50,
      state: 'unfolded',
      hingeWidthPx: 12,
    },
    userAgent: UA_ANDROID_FOLD,
    aspectRatio: '22:9',
    specLabel: '6.7" Clamshell · Horizontal Fold',
  },
  {
    id: 'pixel-9-pro-fold',
    name: 'Pixel 9 Pro Fold (Unfolded)',
    shortName: 'Pixel Fold Open',
    category: 'foldable',
    width: 852,
    height: 852,
    defaultDpr: 3,
    isMobile: true,
    hasTouch: true,
    isFoldable: true,
    foldConfig: {
      axis: 'vertical',
      foldPositionPercent: 50,
      state: 'unfolded',
      hingeWidthPx: 14,
    },
    userAgent: UA_ANDROID_FOLD,
    aspectRatio: '1:1',
    specLabel: '8.0" Square Inner Display',
  },

  // SMARTPHONES
  {
    id: 'iphone-se',
    name: 'iPhone SE (Compact)',
    shortName: 'iPhone SE',
    category: 'mobile',
    width: 375,
    height: 667,
    defaultDpr: 2,
    isMobile: true,
    hasTouch: true,
    isFoldable: false,
    userAgent: UA_IPHONE,
    aspectRatio: '16:9',
    specLabel: '4.7" Compact Breakpoint',
  },
  {
    id: 'iphone-16',
    name: 'iPhone 16',
    shortName: 'iPhone 16',
    category: 'mobile',
    width: 393,
    height: 852,
    defaultDpr: 3,
    isMobile: true,
    hasTouch: true,
    isFoldable: false,
    userAgent: UA_IPHONE,
    aspectRatio: '19.5:9',
    specLabel: '6.1" Super Retina XDR',
  },
  {
    id: 'iphone-16-pro-max',
    name: 'iPhone 16 Pro Max',
    shortName: 'iPhone 16 PM',
    category: 'mobile',
    width: 440,
    height: 956,
    defaultDpr: 3,
    isMobile: true,
    hasTouch: true,
    isFoldable: false,
    userAgent: UA_IPHONE,
    aspectRatio: '19.5:9',
    specLabel: '6.9" Flagship Mobile',
  },
  {
    id: 'galaxy-s25-ultra',
    name: 'Galaxy S25 Ultra',
    shortName: 'S25 Ultra',
    category: 'mobile',
    width: 412,
    height: 915,
    defaultDpr: 3,
    isMobile: true,
    hasTouch: true,
    isFoldable: false,
    userAgent: UA_ANDROID_MOBILE,
    aspectRatio: '19.5:9',
    specLabel: '6.9" QHD+ Android',
  },
  {
    id: 'mobile-small-320',
    name: 'Small Mobile (320px)',
    shortName: '320px Min',
    category: 'mobile',
    width: 320,
    height: 568,
    defaultDpr: 2,
    isMobile: true,
    hasTouch: true,
    isFoldable: false,
    userAgent: UA_IPHONE,
    aspectRatio: '16:9',
    specLabel: 'Minimum Mobile Stress Test',
  },

  // TABLETS
  {
    id: 'ipad-mini',
    name: 'iPad Mini',
    shortName: 'iPad Mini',
    category: 'tablet',
    width: 744,
    height: 1133,
    defaultDpr: 2,
    isMobile: true,
    hasTouch: true,
    isFoldable: false,
    userAgent: UA_IPAD,
    aspectRatio: '3:2',
    specLabel: '8.3" Liquid Retina',
  },
  {
    id: 'ipad-air-11',
    name: 'iPad Air 11"',
    shortName: 'iPad Air',
    category: 'tablet',
    width: 820,
    height: 1180,
    defaultDpr: 2,
    isMobile: true,
    hasTouch: true,
    isFoldable: false,
    userAgent: UA_IPAD,
    aspectRatio: '10:7',
    specLabel: '11" Standard Tablet',
  },
  {
    id: 'ipad-pro-13',
    name: 'iPad Pro 13"',
    shortName: 'iPad Pro 13',
    category: 'tablet',
    width: 1024,
    height: 1366,
    defaultDpr: 2,
    isMobile: true,
    hasTouch: true,
    isFoldable: false,
    userAgent: UA_IPAD,
    aspectRatio: '4:3',
    specLabel: '13" Tandem OLED',
  },
  {
    id: 'surface-pro-11',
    name: 'Surface Pro 11',
    shortName: 'Surface Pro',
    category: 'tablet',
    width: 912,
    height: 1368,
    defaultDpr: 2,
    isMobile: false,
    hasTouch: true,
    isFoldable: false,
    userAgent: UA_DESKTOP_WIN,
    aspectRatio: '3:2',
    specLabel: '13" Windows Touch Tablet',
  },

  // LAPTOPS
  {
    id: 'macbook-air-13',
    name: 'MacBook Air 13"',
    shortName: 'MBA 13"',
    category: 'laptop',
    width: 1280,
    height: 800,
    defaultDpr: 2,
    isMobile: false,
    hasTouch: false,
    isFoldable: false,
    userAgent: UA_DESKTOP_MAC,
    aspectRatio: '16:10',
    specLabel: '1280×800 Retina 2x',
  },
  {
    id: 'laptop-hd-1366',
    name: 'Windows Laptop (1366×768)',
    shortName: 'Laptop 1366',
    category: 'laptop',
    width: 1366,
    height: 768,
    defaultDpr: 2,
    isMobile: false,
    hasTouch: false,
    isFoldable: false,
    userAgent: UA_DESKTOP_WIN,
    aspectRatio: '16:9',
    specLabel: 'Classic Windows Laptop',
  },
  {
    id: 'macbook-pro-14',
    name: 'MacBook Pro 14"',
    shortName: 'MBP 14"',
    category: 'laptop',
    width: 1512,
    height: 982,
    defaultDpr: 2,
    isMobile: false,
    hasTouch: false,
    isFoldable: false,
    userAgent: UA_DESKTOP_MAC,
    aspectRatio: '16:10',
    specLabel: '1512×982 Liquid Retina XDR',
  },
  {
    id: 'macbook-pro-16',
    name: 'MacBook Pro 16"',
    shortName: 'MBP 16"',
    category: 'laptop',
    width: 1728,
    height: 1117,
    defaultDpr: 2,
    isMobile: false,
    hasTouch: false,
    isFoldable: false,
    userAgent: UA_DESKTOP_MAC,
    aspectRatio: '16:10',
    specLabel: '1728×1117 Studio Laptop',
  },

  // DESKTOPS & 4K
  {
    id: 'desktop-fhd',
    name: 'Desktop Full HD (1080p)',
    shortName: 'Desktop 1080p',
    category: 'desktop',
    width: 1920,
    height: 1080,
    defaultDpr: 2,
    isMobile: false,
    hasTouch: false,
    isFoldable: false,
    userAgent: UA_DESKTOP_WIN,
    aspectRatio: '16:9',
    specLabel: '1920×1080 @2x = 4K Output',
  },
  {
    id: 'desktop-qhd',
    name: 'Desktop QHD (1440p)',
    shortName: 'Desktop 1440p',
    category: 'desktop',
    width: 2560,
    height: 1440,
    defaultDpr: 2,
    isMobile: false,
    hasTouch: false,
    isFoldable: false,
    userAgent: UA_DESKTOP_WIN,
    aspectRatio: '16:9',
    specLabel: '2560×1440 @2x = 5K Output',
  },
  {
    id: 'ultrawide-21-9',
    name: 'Ultra-Wide Monitor (21:9)',
    shortName: 'Ultra-Wide',
    category: 'desktop',
    width: 3440,
    height: 1440,
    defaultDpr: 1,
    isMobile: false,
    hasTouch: false,
    isFoldable: false,
    userAgent: UA_DESKTOP_WIN,
    aspectRatio: '21:9',
    specLabel: '3440×1440 Wide Layout',
  },
  {
    id: 'desktop-4k-uhd',
    name: '4K UHD Display (2160p)',
    shortName: '4K UHD',
    category: 'desktop',
    width: 3840,
    height: 2160,
    defaultDpr: 1,
    isMobile: false,
    hasTouch: false,
    isFoldable: false,
    userAgent: UA_DESKTOP_WIN,
    aspectRatio: '16:9',
    specLabel: 'Native 3840×2160 Viewport',
  },

  // TV & SOCIAL MEDIA
  {
    id: 'smart-tv-4k',
    name: 'Smart TV 16:9 (4K Scale)',
    shortName: 'Smart TV',
    category: 'tv-social',
    width: 1920,
    height: 1080,
    defaultDpr: 2,
    isMobile: false,
    hasTouch: false,
    isFoldable: false,
    userAgent: UA_DESKTOP_WIN,
    aspectRatio: '16:9',
    specLabel: '10-Foot UI · 3840×2160',
  },
  {
    id: 'open-graph-card',
    name: 'Open Graph / Link Card',
    shortName: 'OG 1200×630',
    category: 'tv-social',
    width: 1200,
    height: 630,
    defaultDpr: 2,
    isMobile: false,
    hasTouch: false,
    isFoldable: false,
    userAgent: UA_DESKTOP_MAC,
    aspectRatio: '1.91:1',
    specLabel: 'Social Meta Preview',
  },
  {
    id: 'social-story-9-16',
    name: 'Vertical Story / Reel (9:16)',
    shortName: 'Story 9:16',
    category: 'tv-social',
    width: 540,
    height: 960,
    defaultDpr: 2,
    isMobile: true,
    hasTouch: true,
    isFoldable: false,
    userAgent: UA_IPHONE,
    aspectRatio: '9:16',
    specLabel: '1080×1920 Vertical Showcase',
  },
  {
    id: 'social-post-4-5',
    name: 'Portrait Feed Post (4:5)',
    shortName: 'Post 4:5',
    category: 'tv-social',
    width: 540,
    height: 675,
    defaultDpr: 2,
    isMobile: true,
    hasTouch: true,
    isFoldable: false,
    userAgent: UA_IPHONE,
    aspectRatio: '4:5',
    specLabel: '1080×1350 Portfolio Crop',
  },
];

export const DEVICE_PACKS: readonly DevicePack[] = [
  {
    id: 'core-responsive',
    name: 'Core Responsive (4)',
    description: 'iPhone 16 Pro Max, iPhone Fold (Unfolded), iPad Pro 13", Desktop 1080p',
    deviceIds: ['iphone-16-pro-max', 'iphone-fold-unfolded', 'ipad-pro-13', 'desktop-fhd'],
  },
  {
    id: 'foldable-suite',
    name: 'Foldables Suite (5)',
    description: 'iPhone Fold Cover & Unfolded, Galaxy Z Fold 6 Cover & Unfolded, Pixel 9 Pro Fold',
    deviceIds: [
      'iphone-fold-cover',
      'iphone-fold-unfolded',
      'galaxy-z-fold-6-cover',
      'galaxy-z-fold-6-unfolded',
      'pixel-9-pro-fold',
    ],
  },
  {
    id: 'all-breakpoints',
    name: 'Full Breakpoints (7)',
    description: '320px, iPhone 16, iPhone Fold, iPad Air, MacBook 14", Desktop 1080p, 4K UHD',
    deviceIds: [
      'mobile-small-320',
      'iphone-16',
      'iphone-fold-unfolded',
      'ipad-air-11',
      'macbook-pro-14',
      'desktop-fhd',
      'desktop-4k-uhd',
    ],
  },
  {
    id: 'social-showcase',
    name: 'Showcase & Social (4)',
    description: 'Desktop 1080p, Open Graph, Story 9:16, Feed Post 4:5',
    deviceIds: ['desktop-fhd', 'open-graph-card', 'social-story-9-16', 'social-post-4-5'],
  },
];

export function findPresetById(id: string): DevicePreset | undefined {
  return DEVICE_PRESETS.find((d) => d.id === id);
}
