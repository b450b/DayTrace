using System.Windows;
using DayTrace.Desktop.Services;
using DayTrace.Desktop.ViewModels;

namespace DayTrace.Desktop;

public partial class MainWindow : Window
{
    public MainWindow() : this(new DemoDayTraceService()) { }

    internal MainWindow(IDayTraceService service)
    {
        InitializeComponent();
        var viewModel = new MainViewModel(service);
        DataContext = viewModel;
        Loaded += async (_, _) => await viewModel.LoadDayAsync();
    }
}
