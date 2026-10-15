import { NativeTabs } from 'expo-router/unstable-native-tabs';
import React from 'react';

import { useTheme } from '@/hooks/use-theme';

// The platform's own tab bar, drawn by iOS (material, blur, label fonts and
// accessibility all come from the system). The only override is the selected
// tint: ink rather than the default blue or the accent, so the bar doesn't
// spend the screen's one orange element.
//
// Each trigger names a route group — `(home)` and `(quotes)` — because every
// tab holds its own native Stack (for the large-title navigation bar).
// Icons are SF Symbols on iOS; Android keeps the bundled PNGs.
export default function AppTabs() {
  const theme = useTheme();

  return (
    <NativeTabs tintColor={theme.ink}>
      <NativeTabs.Trigger name="(home)">
        <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: 'house', selected: 'house.fill' }}
          src={require('@/assets/images/tabIcons/home.png')}
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="(quotes)">
        <NativeTabs.Trigger.Label>Quotes</NativeTabs.Trigger.Label>
        {/* Android has no document PNG yet, so it keeps the starter compass. */}
        <NativeTabs.Trigger.Icon
          sf={{ default: 'doc.text', selected: 'doc.text.fill' }}
          src={require('@/assets/images/tabIcons/explore.png')}
        />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
