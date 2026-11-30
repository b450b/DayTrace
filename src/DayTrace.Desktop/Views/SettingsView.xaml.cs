using System;
using System.Windows;
using System.Windows.Controls;

namespace DayTrace.Desktop.Views;

public partial class SettingsView : UserControl
{
    public SettingsView() => InitializeComponent();

    private void SetTheme(object sender, RoutedEventArgs e)
    {
        var palette = ((CheckBox)sender).IsChecked == true ? "Dark" : "Light";
        Application.Current.Resources.MergedDictionaries[0] = new ResourceDictionary
        {
            Source = new Uri($"/DayTrace.Desktop;component/Views/Palettes/{palette}.xaml", UriKind.Relative)
        };
    }
}
