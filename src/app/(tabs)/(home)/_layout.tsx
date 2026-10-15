import { Stack } from 'expo-router';
import React from 'react';

// The Home tab's own native stack, so the tab gets a real iOS navigation bar
// with a large title that collapses as the list scrolls. (Native Tabs draw no
// header of their own — the docs recommend nesting a Stack in each tab.)
//
// The group name `(home)` is what the tab bar's trigger points at; groups
// don't appear in URLs, so this screen is still `/`. Header colours and the
// ink tint come from the root ThemeProvider.
export default function HomeStackLayout() {
  return (
    <Stack
      screenOptions={{
        headerLargeTitleEnabled: true,
        // No hairline under the bar at rest; iOS adds one once content scrolls under it.
        headerLargeTitleShadowVisible: false,
      }}>
      <Stack.Screen name="index" options={{ title: 'SnapQuote' }} />
    </Stack>
  );
}
