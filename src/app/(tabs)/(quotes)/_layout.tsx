import { Stack } from 'expo-router';
import React from 'react';

// The Quotes tab's own native stack, for the same reason as `(home)`: a
// standard navigation bar with a large "Quotes" title that collapses on
// scroll. The URL stays `/quotes` because groups don't appear in paths.
export default function QuotesStackLayout() {
  return (
    <Stack
      screenOptions={{
        headerLargeTitleEnabled: true,
        headerLargeTitleShadowVisible: false,
      }}>
      <Stack.Screen name="quotes" options={{ title: 'Quotes' }} />
    </Stack>
  );
}
