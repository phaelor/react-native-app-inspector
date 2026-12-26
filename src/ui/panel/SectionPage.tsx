import type { ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import { LargeTitle } from './LargeTitle';

// The shell's scroll view pads 14 sideways and 10 above; the design has 16 and 0.
const PAGE = { marginHorizontal: 2, marginTop: -10 };

/** A scrolling section that draws its own title. */
export function SectionPage({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}): ReactElement {
  return (
    <View style={PAGE}>
      <LargeTitle title={title} subtitle={subtitle} />
      {children}
    </View>
  );
}
