/**
 * Demo app for react-native-app-inspector.
 *
 * The entire integration is this one wrapper: capture starts automatically,
 * the draggable FPS badge appears, and tapping it opens the inspector panel.
 * The store inside (./src) produces real data to inspect — network requests,
 * actions, navigation, render stats, storage and taps.
 *
 * @format
 */

import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {InspectorRoot} from 'react-native-app-inspector';
import {Shop} from './src/Shop';
import {inspectorStorages, seedDemoStorage} from './src/storages';

seedDemoStorage();

function App(): React.JSX.Element {
  return (
    <InspectorRoot
      badgeCorner="bottom-left"
      storage={AsyncStorage}
      storages={inspectorStorages}>
      <SafeAreaProvider>
        <Shop />
      </SafeAreaProvider>
    </InspectorRoot>
  );
}

export default App;
