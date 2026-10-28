import {
  Tabs,
  TabList,
  TabTrigger,
  TabSlot,
  TabTriggerSlotProps,
  TabListProps,
} from 'expo-router/ui';
import React, { type Ref } from 'react';
import { Pressable, View, StyleSheet, type PressableInstance } from 'react-native';

import { ThemedText } from './themed-text';
import { ThemedView } from './themed-view';

import { MaxContentWidth, MinTouchTarget, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

// Web only: a minimal top bar standing in for the native tab bar. Each href
// lands in its tab's route group (`(home)`, `(quotes)`); the URLs are unchanged.
export default function AppTabs() {
  return (
    <Tabs>
      <TabSlot style={{ height: '100%' }} />
      <TabList asChild>
        <CustomTabList>
          <TabTrigger name="home" href="/" asChild>
            <TabButton>Home</TabButton>
          </TabTrigger>
          <TabTrigger name="quotes" href="/quotes" asChild>
            <TabButton>Quotes</TabButton>
          </TabTrigger>
        </CustomTabList>
      </TabList>
    </Tabs>
  );
}

// Selection is carried by weight and colour, and exposed to assistive tech as
// the tab's selected state. At least 44pt tall so it's a comfortable target.
export function TabButton({ children, isFocused, ref, ...props }: TabTriggerSlotProps) {
  return (
    <Pressable
      {...props}
      // expo-router 58 still types this slot's ref as `View` (the component),
      // which RN 0.88's strict types reject; at runtime it's the host instance.
      ref={ref as Ref<PressableInstance>}
      accessibilityRole="tab"
      accessibilityState={{ selected: !!isFocused }}
      style={({ pressed }) => [styles.tabButton, pressed && styles.pressed]}>
      <ThemedText type={isFocused ? 'bodyBold' : 'body'} themeColor={isFocused ? 'ink' : 'muted'}>
        {children}
      </ThemedText>
    </Pressable>
  );
}

export function CustomTabList(props: TabListProps) {
  const theme = useTheme();

  return (
    <ThemedView {...props} style={[styles.tabListContainer, { borderBottomColor: theme.hairline }]}>
      <View style={styles.innerContainer}>
        <ThemedText type="bodyBold" style={styles.brand}>
          SnapQuote
        </ThemedText>

        {props.children}
      </View>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  tabListContainer: {
    position: 'absolute',
    width: '100%',
    paddingHorizontal: Spacing.four,
    justifyContent: 'center',
    alignItems: 'center',
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  innerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    flexGrow: 1,
    gap: Spacing.four,
    maxWidth: MaxContentWidth,
  },
  brand: {
    marginRight: 'auto',
  },
  pressed: {
    opacity: 0.6,
  },
  tabButton: {
    minHeight: MinTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: Spacing.two,
  },
});
